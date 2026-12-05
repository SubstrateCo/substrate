import { createRepositories } from "@substrate/database";
import {
  claimOutbox,
  finishOutbox,
  fireReviews,
  fireRoutines,
  pruneRecords,
  recordOutbox,
  sweepAgentLeases,
} from "@substrate/database/trusted";

import { createApp } from "./app";
import { createGoogleLinkTickets } from "./auth/google/link";
import { createAuthPublisher } from "./auth/realtime/publisher";
import { createAuth } from "./auth/server";
import { createSessionApi } from "./auth/session-api";
import { environment } from "./environment";
import { createServerDatabase } from "./infrastructure/database";
import { createSmtpMail } from "./mail/service";
import { createServices } from "./services";
import { createCommittedPublisher } from "./shared/committed";
import { createScopes } from "./shared/scope/scope";
import { changesWorkspace } from "./shared/workspace-changes";
import { createS3Storage } from "./storage/s3";
import { createCalendarProviders } from "./v1/calendar/providers";
import { createCalendarSync } from "./v1/calendar/sync";
import { createSharpImageCodec } from "./v1/files/images/image";
import { createMeetingIce } from "./v1/meetings/ice/turn";
import { createCloudflareSfu } from "./v1/meetings/sfu/sfu";
import { createSharingMail } from "./v1/messaging/sharing/mail";
import { createPush } from "./v1/notifications/push";
import { createOutboxRelay } from "./v1/realtime/fanout/outbox-relay";
import { createRedisPublisher } from "./v1/realtime/fanout/publisher";
import { createRealtimeRoutes } from "./v1/realtime/routes";
import { createRealtimeService } from "./v1/realtime/service";

const { db, close: closeDatabase } = createServerDatabase();
const { mail, close: closeMail } = createSmtpMail();
const refresh = createRedisPublisher({
  record: async (hints) => {
    await recordOutbox(db, hints);
  },
  finish: (id) => finishOutbox(db, id),
});
const outboxRelay = createOutboxRelay({
  claim: () => claimOutbox(db),
  send: refresh.send,
  finish: (id) => finishOutbox(db, id),
  reportFailure: (message) => console.warn(message),
});
const repositories = createRepositories(db, { workspaceCacheMs: 5_000 });
const publish = createCommittedPublisher({
  publish: (hints, stored) => {
    changesWorkspace(hints, (filter) => repositories.forgetWorkspaces(filter));
    return refresh.publish(hints, stored);
  },
  sharingMail: { trigger: () => sharingMail.worker.trigger() },
  push: {
    trigger: () => push?.worker.trigger(),
    queueAgentWork: (userIds) => push?.queueAgentWork(userIds),
  },
});
const sharingMail = createSharingMail({ db, mail, publish });
const push = environment.push
  ? createPush({ db, config: environment.push, webURL: environment.webURL })
  : undefined;
const auth = createAuth({
  db,
  mail,
  publish,
  realtime: createAuthPublisher(db, publish),
  calendarSync: { trigger: () => calendarSync.worker.trigger() },
});
const storage = createS3Storage();
const calendarProviders = createCalendarProviders(environment.calendarProviders, auth);
const calendarSync = createCalendarSync({ db, publish, providers: calendarProviders });
const realtime = createRealtimeService({
  db,
  auth,
  onChanges: (changes) => {
    changesWorkspace(changes, (filter) => repositories.forgetWorkspaces(filter));
  },
});
const services = createServices({
  db,
  storage,
  images: createSharpImageCodec(),
  publish,
  apiURL: environment.apiURL,
  desktop: {
    desktopScheme: environment.desktopScheme,
    webURL: environment.webURL,
    windowsDownloadURL: environment.windowsDownloadURL,
    macDownloadURL: environment.macDownloadURL,
  },
  calendar: {
    providers: calendarProviders,
    triggerSync: () => calendarSync.worker.trigger(),
  },
  googleLink: createGoogleLinkTickets(auth, { apiURL: environment.apiURL }),
  pushPublicKey: environment.push?.publicKey,
  skillCatalogURL: environment.skillCatalogURL,
  fetchLinkTitles: environment.fetchLinkTitles,
  meetingSfu: environment.meetingSfu ? createCloudflareSfu(environment.meetingSfu) : undefined,
  meetingIce: createMeetingIce(
    environment.meetingTurn,
    undefined,
    Boolean(
      environment.meetingSfu &&
      environment.meetingSfu.apiURL !== "https://rtc.live.cloudflare.com/v1",
    ),
  ),
});
const scopes = createScopes({
  api: createSessionApi(auth.api),
  repositories,
});
const realtimeRoutes = createRealtimeRoutes(realtime.hub, environment.trustedOrigins);
const app = createApp({
  auth,
  services,
  scopes,
  trustedOrigins: environment.trustedOrigins,
  realtime: realtimeRoutes,
  measureWork: environment.measureWork,
});
await realtime.start();
const stopSharingMail = sharingMail.start();
const stopPush = push?.start() ?? (async () => {});
const stopCalendarSync = calendarSync.start();
const stopOutboxRelay = outboxRelay.start();
const server = Bun.serve({
  port: environment.port,
  websocket: realtimeRoutes.websocket,
  fetch: app.fetch,
});
console.log(`Substrate API listening on ${server.url}`);

let cleaning = false;
async function cleanup() {
  if (cleaning) return;
  cleaning = true;
  try {
    await services.files.cleanup();
  } catch (error) {
    console.error("Storage cleanup failed", error instanceof Error ? error.name : "Unknown error");
  }
  try {
    await pruneRecords(db);
  } catch (error) {
    console.error("Record cleanup failed", error instanceof Error ? error.name : "Unknown error");
  } finally {
    cleaning = false;
  }
}
void cleanup();
const cleanupTimer = setInterval(() => void cleanup(), 60 * 60_000);
cleanupTimer.unref();

let sweeping = false;
async function sweepLeases() {
  if (sweeping) return;
  sweeping = true;
  try {
    await publish(await sweepAgentLeases(db));
  } catch (error) {
    console.error("Lease sweep failed", error instanceof Error ? error.name : "Unknown error");
  } finally {
    sweeping = false;
  }
}
const leaseTimer = setInterval(() => void sweepLeases(), 60_000);
leaseTimer.unref();

let sweepingMeetings = false;
async function sweepMeetings() {
  if (sweepingMeetings) return;
  sweepingMeetings = true;
  try {
    await services.meetings.sweep();
  } catch (error) {
    console.error("Meeting cleanup failed", error instanceof Error ? error.name : "Unknown error");
  } finally {
    sweepingMeetings = false;
  }
}
void sweepMeetings();
const meetingTimer = setInterval(() => void sweepMeetings(), 5_000);
meetingTimer.unref();

let cleaningMeetingMedia = false;
async function cleanupMeetingMedia() {
  if (cleaningMeetingMedia) return;
  cleaningMeetingMedia = true;
  try {
    await services.meetings.cleanup();
  } catch (error) {
    console.error(
      "Meeting media cleanup failed",
      error instanceof Error ? error.name : "Unknown error",
    );
  } finally {
    cleaningMeetingMedia = false;
  }
}
void cleanupMeetingMedia();
const meetingMediaTimer = setInterval(() => void cleanupMeetingMedia(), 5_000);
meetingMediaTimer.unref();

let scheduling = false;
async function scheduleRoutines() {
  if (scheduling) return;
  scheduling = true;
  try {
    await publish(await fireRoutines(db));
  } catch (error) {
    console.error(
      "Routine scheduling failed",
      error instanceof Error ? error.name : "Unknown error",
    );
  } finally {
    scheduling = false;
  }
}
const routineTimer = setInterval(() => void scheduleRoutines(), 30_000);
routineTimer.unref();

let reviewing = false;
async function scheduleReviews() {
  if (reviewing) return;
  reviewing = true;
  try {
    await publish(await fireReviews(db));
  } catch (error) {
    console.error(
      "Subscription review scheduling failed",
      error instanceof Error ? error.name : "Unknown error",
    );
  } finally {
    reviewing = false;
  }
}
const reviewTimer = setInterval(() => void scheduleReviews(), 10 * 60_000);
reviewTimer.unref();

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(cleanupTimer);
  clearInterval(leaseTimer);
  clearInterval(meetingTimer);
  clearInterval(meetingMediaTimer);
  clearInterval(routineTimer);
  clearInterval(reviewTimer);
  realtime.stop();
  void server
    .stop(true)
    .then(() => stopSharingMail())
    .then(() => stopPush())
    .then(() => stopCalendarSync())
    .then(() => stopOutboxRelay())
    .then(() => refresh.close())
    .then(() => closeMail())
    .then(() => closeDatabase())
    .catch(() => {
      console.error("Server shutdown failed");
      process.exitCode = 1;
    });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
