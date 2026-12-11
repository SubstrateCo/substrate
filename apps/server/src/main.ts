import { createRepositories } from "@substrate/database";
import {
  claimOutbox,
  finishOutbox,
  fireReviews,
  pruneRecords,
  recordOutbox,
  resolveMessageAnalytics,
} from "@substrate/database/trusted";

import { createApp } from "./app";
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
import { BackgroundWorkError } from "./shared/background-work-error";
import { createCommittedPublisher } from "./shared/committed";
import { createRateLimiter } from "./shared/rate-limit/store";
import { createScopes } from "./shared/scope/scope";
import { createWakeLoop } from "./shared/wake-loop";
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
import { createSharpImageCodec } from "./v1/files/images/image";
import { createMeetingIce } from "./v1/meetings/ice/turn";
import { createCloudflareSfu } from "./v1/meetings/sfu/sfu";
import { createMeetingSweeper } from "./v1/meetings/sweeper";
import { createSharingMail } from "./v1/messaging/sharing/mail";
import { createPush } from "./v1/notifications/push";
import { createOutboxRelay } from "./v1/realtime/fanout/outbox-relay";
import { createOutboxFinisher, createRedisPublisher } from "./v1/realtime/fanout/publisher";
import { createRealtimeRoutes } from "./v1/realtime/routes";
import { createRealtimeService } from "./v1/realtime/service";
import { Effect, Exit, Scope } from "effect";

const { db, close: closeDatabase } = createServerDatabase();
const rateLimiter = createRateLimiter({
  url: environment.valkeyURL,
  prefix: `${environment.realtimeChannel}:rate:v1`,
});
const { db: readOnlyDb, close: closeReadOnlyDatabase } = createReadOnlyServerDatabase();
const mailScope = Effect.runSync(Scope.make());
const { mail, billingMail } = Effect.runSync(
  createSmtpMail().pipe(Effect.provideService(Scope.Scope, mailScope)),
);
const closeMail = () => Effect.runPromise(Scope.close(mailScope, Exit.void));
const posthog = environment.posthogApiKey ? createPostHog(environment.posthogApiKey) : undefined;
const analytics = createAnalytics(posthog, (fact) => resolveMessageAnalytics(readOnlyDb, fact));
const outboxScope = Effect.runSync(Scope.make());
const published = Effect.runSync(
  createOutboxFinisher((ids) => finishOutbox(db, ids)).pipe(
    Effect.provideService(Scope.Scope, outboxScope),
  ),
);
const refresh = createRedisPublisher({
  record: async (hints) => {
    await recordOutbox(db, hints);
  },
  finish: published.finish,
  retry: () => Effect.runSync(outboxRelay.retry),
});
const outboxRelay = Effect.runSync(
  createOutboxRelay({
    claim: () => claimOutbox(db),
    send: refresh.send,
    // Claimed batches wait at least 5 s before another claim, far beyond the 50 ms delete batch.
    finish: published.finish,
    reportFailure: (message) => console.warn(message),
  }).pipe(Effect.provideService(Scope.Scope, outboxScope)),
);
const repositories = createRepositories(db, { workspaceCacheMs: 30_000 });
function forgetWorkspaces(filter?: { userId?: string; organizationId?: string }) {
  repositories.forgetWorkspaces(filter);
  sessions.forget(filter);
}
const publish = createCommittedPublisher({
  analytics,
  publish: (hints, stored) => {
    changesWorkspace(hints, forgetWorkspaces);
    Effect.runSync(meetingSweeper.changed(hints));
    Effect.runSync(leaseSweeper.changed(hints));
    Effect.runSync(stripeBillingLoop?.changed(hints) ?? Effect.void);
    return refresh.publish(hints, stored);
  },
  sharingMail: { trigger: () => Effect.runSync(sharingMail.trigger) },
  push: {
    trigger: () => Effect.runSync(push.trigger),
    queueAgentWork: (userIds) => Effect.runSync(push.queueAgentWork(userIds)),
  },
  routines: { wake: () => Effect.runSync(routineScheduler.wake()) },
});
const stripeClient = environment.stripe ? createStripeBilling(environment.stripe) : undefined;
const stripe = stripeClient && {
  client: stripeClient,
  work: createStripeBillingWork({ db, publish, stripe: stripeClient }),
};
const workerScope = Effect.runSync(Scope.make());
const stripeBillingLoop =
  stripe &&
  Effect.runSync(
    createStripeBillingLoop({ db, work: stripe.work }).pipe(
      Effect.provideService(Scope.Scope, workerScope),
    ),
  );
const routineScheduler = Effect.runSync(
  createRoutineScheduler({ db, publish }).pipe(Effect.provideService(Scope.Scope, workerScope)),
);
const leaseSweeper = Effect.runSync(
  createLeaseSweeper({ db, publish }).pipe(Effect.provideService(Scope.Scope, workerScope)),
);
const auth = createAuth({
  rateLimiter,
  analytics,
  db,
  mail,
  publish,
  realtime: createAuthPublisher(db, publish),
  calendarSync: { trigger: () => Effect.runSync(calendarSync.trigger) },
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
    Effect.runSync(meetingSweeper.changed(changes));
    Effect.runSync(leaseSweeper.changed(changes));
    Effect.runSync(stripeBillingLoop?.changed(changes) ?? Effect.void);
  },
});
// Only API scopes use this cache; realtime and Better Auth's own routes read sessions themselves.
const sessions = cacheSessions(createSessionApi(auth.api), { ttlMs: 60_000 });
const services = createServices({
  rateLimiter,
  db,
  readOnlyDb,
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
const meetingSweeper = Effect.runSync(
  createMeetingSweeper(services.meetings).pipe(Effect.provideService(Scope.Scope, workerScope)),
);
const scopes = createScopes({
  rateLimiter,
  api: sessions.api,
  repositories,
});
const realtimeRoutes = createRealtimeRoutes(realtime.hub, environment.trustedOrigins);
const app = createApp({
  rateLimiter,
  clientIpSource: environment.clientIpSource,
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
const sharingMailScope = Effect.runSync(Scope.make());
const sharingMail = Effect.runSync(
  createSharingMail({ db, mail, publish }).pipe(
    Effect.provideService(Scope.Scope, sharingMailScope),
  ),
);
const stopSharingMail = () => Effect.runPromise(Scope.close(sharingMailScope, Exit.void));
const calendarSyncScope = Effect.runSync(Scope.make());
const calendarSync = Effect.runSync(
  createCalendarSync({ db, publish, providers: calendarProviders }).pipe(
    Effect.provideService(Scope.Scope, calendarSyncScope),
  ),
);
const stopCalendarSync = () => Effect.runPromise(Scope.close(calendarSyncScope, Exit.void));
const realtimeScope = Effect.runSync(Scope.make());
await Effect.runPromise(realtime.start.pipe(Effect.provideService(Scope.Scope, realtimeScope)));
const stopOutboxRelay = () => Effect.runPromise(Scope.close(outboxScope, Exit.void));
const server = Bun.serve({
  port: environment.port,
  websocket: realtimeRoutes.websocket,
  fetch: app.fetch,
});
console.log(`Substrate API listening on ${server.url}`);

async function cleanup() {
  try {
    await services.files.cleanup();
  } catch (error) {
    console.error("Storage cleanup failed", error instanceof Error ? error.name : "Unknown error");
  }
  try {
    await pruneRecords(db);
  } catch (error) {
    console.error("Record cleanup failed", error instanceof Error ? error.name : "Unknown error");
  }
}
Effect.runSync(
  createWakeLoop(
    Effect.tryPromise({
      try: cleanup,
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    { backstopMs: 60 * 60_000 },
  ).pipe(Effect.provideService(Scope.Scope, workerScope)),
);

// Without Stripe nobody can pay, so no locked workspace is ever deleted.
if (stripe)
  Effect.runSync(
    createOrganizationDeletionLoop({
      enabled: environment.deleteLockedOrganizations,
      deletion: createOrganizationDeletion({
        db,
        purge: services.organizationPurge,
        mail: billingMail,
      }),
    }).pipe(Effect.provideService(Scope.Scope, workerScope)),
  );

async function scheduleReviews() {
  try {
    await publish(await fireReviews(db));
  } catch (error) {
    console.error(
      "Subscription review scheduling failed",
      error instanceof Error ? error.name : "Unknown error",
    );
  }
}
Effect.runSync(
  createWakeLoop(
    Effect.tryPromise({
      try: scheduleReviews,
      catch: (cause) => new BackgroundWorkError({ cause }),
    }),
    { backstopMs: 10 * 60_000 },
  ).pipe(Effect.provideService(Scope.Scope, workerScope)),
);

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  rateLimiter.close();
  void server
    .stop(true)
    .then(() => Effect.runPromise(Scope.close(workerScope, Exit.void)))
    .then(() => Effect.runPromise(Scope.close(realtimeScope, Exit.void)))
    .then(() => stopSharingMail())
    .then(() => stopPush())
    .then(() => stopCalendarSync())
    .then(() => stopOutboxRelay())
    .then(() => Effect.runPromise(published.flush))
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
