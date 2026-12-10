import { createRepositories } from "@substrate/database";
import {
  claimOutbox,
  finishOutbox,
  fireReviews,
  pruneRecords,
  recordOutbox,
  saveFreemailList,
  readFreemailList,
  resolveMessageAnalytics,
} from "@substrate/database/trusted";

import { createApp } from "./app";
import { createExternalOAuthGateway } from "./auth/external-oauth";
import { createFreemailPolicy } from "./auth/freemail/policy";
import { createFreemailRefresh } from "./auth/freemail/refresh";
import { createGoogleLinkTickets } from "./auth/google/link";
import { createAuthPublisher } from "./auth/realtime/publisher";
import { createAuth } from "./auth/server";
import { createSessionApi } from "./auth/session-api";
import { cacheSessions } from "./auth/session-cache";
import { environment } from "./environment";
import { createReadOnlyServerDatabase, createServerDatabase } from "./infrastructure/database";
import { createAnalytics } from "./integrations/posthog/analytics";
import { createPostHog } from "./integrations/posthog/client";
import { createStripeBilling } from "./integrations/stripe/client";
import { createSmtpMail } from "./mail/service";
import { createServices } from "./services";
import { createCommittedPublisher } from "./shared/committed";
import { createScopes } from "./shared/scope/scope";
import { serverSecretBox } from "./shared/secret-box";
import { changesWorkspace } from "./shared/workspace-changes";
import { createS3Storage } from "./storage/s3";
import { createLeaseSweeper } from "./v1/agent-work/lease-sweeper";
import { createRoutineScheduler } from "./v1/agent-work/routine-scheduler";
import { createOrganizationDeletion } from "./v1/billing/deletion";
import { createOrganizationDeletionLoop } from "./v1/billing/deletion-loop";
import { createStripeBillingWork } from "./v1/billing/stripe-billing";
import { createStripeBillingLoop } from "./v1/billing/stripe-loop";
import { createCalendarProviders } from "./v1/calendar/providers";
import { createCalendarSync } from "./v1/calendar/sync";
import { createExternalKeyIssuer } from "./v1/external-assistants/keys";
import { createWakePoster } from "./v1/external-assistants/wake/challenge";
import { createWakeDelivery } from "./v1/external-assistants/wake/delivery";
import { createWakeSender } from "./v1/external-assistants/wake/sender";
import { createSharpImageCodec } from "./v1/files/images/image";
import { createMeetingIce } from "./v1/meetings/ice/turn";
import { createCloudflareSfu } from "./v1/meetings/sfu/sfu";
import { createMeetingSweeper } from "./v1/meetings/sweeper";
import { createSharingMail } from "./v1/messaging/sharing/mail";
import { createPush } from "./v1/notifications/push";
import { createOutboxRelay } from "./v1/realtime/fanout/outbox-relay";
import { batchOutboxFinish, createRedisPublisher } from "./v1/realtime/fanout/publisher";
import { createRealtimeRoutes } from "./v1/realtime/routes";
import { createRealtimeService } from "./v1/realtime/service";
import { Effect, Exit, Scope } from "effect";

const { db, close: closeDatabase } = createServerDatabase();
const { db: readOnlyDb, close: closeReadOnlyDatabase } = createReadOnlyServerDatabase();
const { mail, billingMail, close: closeMail } = createSmtpMail();
const posthog = environment.posthogApiKey ? createPostHog(environment.posthogApiKey) : undefined;
const analytics = createAnalytics(posthog, (fact) => resolveMessageAnalytics(readOnlyDb, fact));
const freemail = createFreemailPolicy();
const freemailRefresh = createFreemailRefresh({
  store: {
    read: () => readFreemailList(db),
    save: (domains, fetchedAt) => saveFreemailList(db, domains, fetchedAt),
  },
  replace: freemail.replace,
  reportFailure: () => console.warn("Freemail list refresh failed; keeping the last saved list."),
});
const published = batchOutboxFinish((ids) => finishOutbox(db, ids));
const refresh = createRedisPublisher({
  record: async (hints) => {
    await recordOutbox(db, hints);
  },
  finish: published.finish,
  retry: () => outboxRelay.retry(),
});
const outboxRelay = createOutboxRelay({
  claim: () => claimOutbox(db),
  send: refresh.send,
  // Claimed batches wait at least 5 s before another claim, far beyond the 50 ms delete batch.
  finish: published.finish,
  reportFailure: (message) => console.warn(message),
});
const repositories = createRepositories(db, { workspaceCacheMs: 30_000 });
function forgetWorkspaces(filter?: { userId?: string; organizationId?: string }) {
  repositories.forgetWorkspaces(filter);
  sessions.forget(filter);
}
const publish = createCommittedPublisher({
  analytics,
  publish: (hints, stored) => {
    changesWorkspace(hints, forgetWorkspaces);
    meetingSweeper.changed(hints);
    leaseSweeper.changed(hints);
    stripeBillingLoop?.changed(hints);
    return refresh.publish(hints, stored);
  },
  sharingMail: { trigger: () => sharingMail.trigger() },
  push: {
    trigger: () => Effect.runSync(push.trigger),
    queueAgentWork: (userIds) => Effect.runSync(push.queueAgentWork(userIds)),
  },
  routines: { wake: () => routineScheduler.wake() },
  wakes: { trigger: () => wakes.trigger() },
});
const stripeClient = environment.stripe ? createStripeBilling(environment.stripe) : undefined;
const stripe = stripeClient && {
  client: stripeClient,
  work: createStripeBillingWork({ db, publish, stripe: stripeClient }),
};
const stripeBillingLoop = stripe && createStripeBillingLoop({ db, work: stripe.work });
const sharingMail = createSharingMail({ db, mail, publish });
const routineScheduler = createRoutineScheduler({ db, publish });
const leaseSweeper = createLeaseSweeper({ db, publish });
// Webhook sender keys are sealed with BETTER_AUTH_SECRET, as calendar tokens are.
const secretBox = serverSecretBox(environment.authSecret);
const sendWake = createWakeSender();
const wakes = createWakeDelivery({
  db,
  publish,
  box: secretBox,
  send: sendWake,
  apiURL: environment.apiURL,
});
const auth = createAuth({
  analytics,
  db,
  mail,
  publish,
  realtime: createAuthPublisher(db, publish),
  calendarSync: { trigger: () => Effect.runSync(calendarSync.trigger) },
  checkEmailDomain: freemail.check,
  organizationPurge: {
    purge: (organizationId) => services.organizationPurge.purge(organizationId),
  },
});
const storage = createS3Storage();
const calendarProviders = createCalendarProviders(auth);
const realtime = createRealtimeService({
  db,
  auth,
  onChanges: (changes) => {
    changesWorkspace(changes, forgetWorkspaces);
    meetingSweeper.changed(changes);
    leaseSweeper.changed(changes);
    stripeBillingLoop?.changed(changes);
  },
});
// Only API scopes use this cache; realtime and Better Auth's own routes read sessions themselves.
const sessions = cacheSessions(createSessionApi(auth.api), { ttlMs: 60_000 });
const services = createServices({
  db,
  readOnlyDb,
  storage,
  images: createSharpImageCodec(),
  publish,
  apiURL: environment.apiURL,
  issueExternalKey: createExternalKeyIssuer(auth),
  externalOAuth: createExternalOAuthGateway(auth, { apiURL: environment.apiURL }),
  secretBox,
  sendWake,
  postWake: createWakePoster(),
  desktop: {
    desktopScheme: environment.desktopScheme,
    webURL: environment.webURL,
    windowsDownloadURL: environment.windowsDownloadURL,
    macDownloadURL: environment.macDownloadURL,
  },
  calendar: {
    providers: calendarProviders,
    triggerSync: () => Effect.runSync(calendarSync.trigger),
  },
  googleLink: createGoogleLinkTickets(auth, {
    apiURL: environment.apiURL,
    webURL: environment.webURL,
  }),
  pushPublicKey: environment.push.publicKey,
  skillCatalogURL: environment.skillCatalogURL,
  fetchLinkTitles: environment.fetchLinkTitles,
  stripe,
  meetingSfu: createCloudflareSfu(environment.meetingSfu),
  meetingIce: createMeetingIce(
    environment.meetingTurn,
    undefined,
    environment.meetingSfu.apiURL !== "https://rtc.live.cloudflare.com/v1",
  ),
});
const meetingSweeper = createMeetingSweeper(services.meetings);
const scopes = createScopes({
  api: sessions.api,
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
const pushScope = Effect.runSync(Scope.make());
const push = Effect.runSync(
  createPush({ db, config: environment.push, webURL: environment.webURL }).pipe(
    Effect.provideService(Scope.Scope, pushScope),
  ),
);
const stopPush = () => Effect.runPromise(Scope.close(pushScope, Exit.void));
const stopFreemailRefresh = freemailRefresh.start();
await freemailRefresh.idle();
await realtime.start();
const stopSharingMail = sharingMail.start();
const stopWakes = wakes.start();
const calendarSyncScope = Effect.runSync(Scope.make());
const calendarSync = Effect.runSync(
  createCalendarSync({ db, publish, providers: calendarProviders }).pipe(
    Effect.provideService(Scope.Scope, calendarSyncScope),
  ),
);
const stopCalendarSync = () => Effect.runPromise(Scope.close(calendarSyncScope, Exit.void));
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

const stopLeaseSweeper = leaseSweeper.start();

const stopMeetingSweeper = meetingSweeper.start();

const stopRoutineScheduler = routineScheduler.start();

const stopStripeBilling = stripeBillingLoop?.start() ?? (async () => {});

// Without Stripe nobody can pay, so no locked workspace is ever deleted.
const organizationDeletion =
  stripe &&
  createOrganizationDeletionLoop({
    enabled: environment.deleteLockedOrganizations,
    deletion: createOrganizationDeletion({
      db,
      purge: services.organizationPurge,
      mail: billingMail,
    }),
  });
const stopOrganizationDeletion = organizationDeletion?.start() ?? (async () => {});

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
  void stopLeaseSweeper();
  void stopMeetingSweeper();
  void stopRoutineScheduler();
  void stopStripeBilling();
  void stopOrganizationDeletion();
  clearInterval(reviewTimer);
  realtime.stop();
  void server
    .stop(true)
    .then(() => stopSharingMail())
    .then(() => stopPush())
    .then(() => stopWakes())
    .then(() => stopCalendarSync())
    .then(() => stopOutboxRelay())
    .then(() => stopFreemailRefresh())
    .then(() => published.flush())
    .then(() => refresh.close())
    .then(() => closeMail())
    .then(() => analytics.drain())
    .then(() => closeDatabase())
    .then(() => closeReadOnlyDatabase())
    .then(() => posthog?.shutdown())
    .catch(() => {
      console.error("Server shutdown failed");
      process.exitCode = 1;
    });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
