import { createRepositories, managedMcp } from "@substrate/database";
import {
  claimOutbox,
  finishOutbox,
  fireReviews,
  pruneRecords,
  readFreemailList,
  recordOutbox,
  resolveMessageAnalytics,
} from "@substrate/database/trusted";

import { createApp } from "./app";
import { createExternalOAuthGateway } from "./auth/external-oauth";
import { isFastE2eSeedEnabled } from "./auth/fast-test-password";
import { createGoogleLinkTickets } from "./auth/google/link";
import { createAuthPublisher } from "./auth/realtime/publisher";
import { createAuth } from "./auth/server";
import { createSessionApi } from "./auth/session-api";
import { cacheSessions } from "./auth/session-cache";
import { createE2eSeedRoutes } from "./e2e/seed-routes";
import { createE2eSeedService } from "./e2e/seed-service";
import { environment } from "./environment";
import { createReadOnlyServerDatabase, createServerDatabase } from "./infrastructure/database";
import { runServer } from "./infrastructure/lifecycle";
import { databaseReadiness } from "./infrastructure/readiness";
import { createMcpBrowserHandoff } from "./integrations/mcp/browser-handoff";
import { startOAuth, completeOAuth } from "./integrations/mcp/oauth";
import { createAnalytics } from "./integrations/posthog/analytics";
import { createPostHog } from "./integrations/posthog/client";
import { createStripeBilling } from "./integrations/stripe/client";
import { createSmtpMail } from "./mail/service";
import { createServices } from "./services";
import { BackgroundWorkError } from "./shared/background-work-error";
import { createCommittedPublisher } from "./shared/committed";
import { createRateLimiter } from "./shared/rate-limit/store";
import { createScopes } from "./shared/scope/scope";
import { serverSecretBox } from "./shared/secret-box";
import { createWakeLoop } from "./shared/wake-loop";
import { changesWorkspace } from "./shared/workspace-changes";
import { createS3Storage } from "./storage/s3";
import { decisionModel } from "./v1/agent-work/decision-gateway";
import { createLeaseSweeper } from "./v1/agent-work/lease-sweeper";
import { createRoutineScheduler } from "./v1/agent-work/routine-scheduler";
import { createThreadDecisions } from "./v1/agent-work/thread-decisions";
import { createOrganizationDeletion } from "./v1/billing/deletion";
import { createOrganizationDeletionLoop } from "./v1/billing/deletion-loop";
import { createStripeBillingWork } from "./v1/billing/stripe-billing";
import { createStripeBillingLoop } from "./v1/billing/stripe-loop";
import { createCalendarProviders } from "./v1/calendar/providers";
import { createCalendarSync } from "./v1/calendar/sync";
import { DeviceRelayHub } from "./v1/devices/relay/hub";
import { createValkeyRelayCluster } from "./v1/devices/relay/valkey";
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
import { createOutboxFinisher, createRedisPublisher } from "./v1/realtime/fanout/publisher";
import { createRealtimeRoutes } from "./v1/realtime/routes";
import { createRealtimeService } from "./v1/realtime/service";
import { Cause, Effect, Exit, Scope } from "effect";

const program = runServer(
  (lifecycle) =>
    Effect.gen(function* () {
      const runSync = Effect.runSyncWith(yield* Effect.context());
      const { db } = yield* Effect.acquireRelease(Effect.sync(createServerDatabase), (database) =>
        Effect.promise(() => database.close()),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const ready = yield* databaseReadiness(
        db,
        environment.production,
        environment.meetingAnalyticsRole,
      );
      const rateLimiter = yield* Effect.acquireRelease(
        Effect.sync(() =>
          createRateLimiter({
            url: environment.valkeyURL,
            prefix: `${environment.realtimeChannel}:rate:v1`,
          }),
        ),
        (limiter) => Effect.sync(() => limiter.close()),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const { db: readOnlyDb } = yield* Effect.acquireRelease(
        Effect.sync(createReadOnlyServerDatabase),
        (database) => Effect.promise(() => database.close()),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const posthog = yield* Effect.acquireRelease(
        Effect.sync(() =>
          environment.posthogApiKey ? createPostHog(environment.posthogApiKey) : undefined,
        ),
        (client) =>
          Effect.promise(async () => {
            await client?.shutdown();
          }),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const analytics = yield* Effect.acquireRelease(
        Effect.sync(() =>
          createAnalytics(posthog, (fact) => resolveMessageAnalytics(readOnlyDb, fact)),
        ),
        (client) => Effect.promise(() => client.drain()),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const { mail, billingMail } = yield* createSmtpMail().pipe(
        Effect.provideService(Scope.Scope, lifecycle.clients),
      );
      const published = yield* createOutboxFinisher((ids) => finishOutbox(db, ids)).pipe(
        Effect.provideService(Scope.Scope, lifecycle.outbox),
      );
      const refresh = yield* Effect.acquireRelease(
        Effect.sync(() =>
          createRedisPublisher({
            record: async (hints) => {
              await recordOutbox(db, hints);
            },
            finish: published.finish,
            retry: () => runSync(outboxRelay.retry),
          }),
        ),
        (publisher) => Effect.sync(() => publisher.close()),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const outboxRelay = yield* createOutboxRelay({
        claim: () => claimOutbox(db),
        send: refresh.send,
        // Claimed batches wait at least 5 s before another claim, far beyond the 50 ms delete batch.
        finish: published.finish,
        reportFailure: (message) => console.warn(message),
      }).pipe(Effect.provideService(Scope.Scope, lifecycle.outbox));
      const repositories = createRepositories(db, { workspaceCacheMs: 30_000 });
      function forgetWorkspaces(filter?: { userId?: string; organizationId?: string }) {
        repositories.forgetWorkspaces(filter);
        sessions.forget(filter);
      }
      const publish = createCommittedPublisher({
        analytics,
        publish: (hints, stored) => {
          changesWorkspace(hints, forgetWorkspaces);
          runSync(meetingSweeper.changed(hints));
          runSync(leaseSweeper.changed(hints));
          runSync(stripeBillingLoop?.changed(hints) ?? Effect.void);
          return refresh.publish(hints, stored);
        },
        sharingMail: { trigger: () => runSync(sharingMail.trigger) },
        push: {
          trigger: () => runSync(push.trigger),
          queueAgentWork: (userIds) => runSync(push.queueAgentWork(userIds)),
        },
        routines: { wake: () => runSync(routineScheduler.wake()) },
        wakes: { trigger: () => runSync(wakes.wake()) },
        threadDecisions: { wake: () => runSync(threadDecisions.wake(Date.now() + 750)) },
      });
      const gateway = decisionModel(environment.decisionGateway);
      const threadDecisions = yield* createThreadDecisions({ db, model: gateway, publish }).pipe(
        Effect.provideService(Scope.Scope, lifecycle.workers),
      );
      const stripeClient = environment.stripe ? createStripeBilling(environment.stripe) : undefined;
      const stripe = stripeClient && {
        client: stripeClient,
        work: createStripeBillingWork({ db, publish, stripe: stripeClient }),
      };
      const stripeBillingLoop =
        stripe &&
        (yield* createStripeBillingLoop({ db, work: stripe.work }).pipe(
          Effect.provideService(Scope.Scope, lifecycle.workers),
        ));
      const routineScheduler = yield* createRoutineScheduler({ db, publish }).pipe(
        Effect.provideService(Scope.Scope, lifecycle.workers),
      );
      const leaseSweeper = yield* createLeaseSweeper({ db, publish }).pipe(
        Effect.provideService(Scope.Scope, lifecycle.workers),
      );
      const auth = createAuth({
        blockedEmailDomains: (yield* Effect.promise(() => readFreemailList(db)))?.domains ?? [],
        rateLimiter,
        analytics,
        db,
        mail,
        publish,
        realtime: createAuthPublisher(db, publish),
        calendarSync: { trigger: () => runSync(calendarSync.trigger) },
        organizationPurge: {
          purge: (organizationId) => services.organizationPurge.purge(organizationId),
        },
      });
      const storage = createS3Storage();
      const secretBox = serverSecretBox(environment.authSecret);
      const sendWake = createWakeSender();
      const wakes = yield* createWakeDelivery({
        db,
        publish,
        box: secretBox,
        send: sendWake,
        apiURL: environment.apiURL,
      }).pipe(Effect.provideService(Scope.Scope, lifecycle.workers));
      const calendarProviders = createCalendarProviders(auth);
      const realtime = createRealtimeService({
        db,
        auth,
        onChanges: (changes) => {
          changesWorkspace(changes, forgetWorkspaces);
          runSync(meetingSweeper.changed(changes));
          runSync(leaseSweeper.changed(changes));
          runSync(stripeBillingLoop?.changed(changes) ?? Effect.void);
        },
      });
      // Only API scopes use this cache; realtime and Better Auth's own routes read sessions themselves.
      const sessions = cacheSessions(createSessionApi(auth.api), { ttlMs: 60_000 });
      const relayHub = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new DeviceRelayHub({
              cluster: createValkeyRelayCluster({
                url: environment.valkeyURL,
                prefix: `${environment.realtimeChannel}:device-relay:v1`,
              }),
            }),
        ),
        (hub) => Effect.promise(() => hub.stop()),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.clients));
      const services = createServices({
        deviceGrantSecret: environment.authSecret,
        relayHub,
        rateLimiter,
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
          macX64DownloadURL: environment.macX64DownloadURL,
        },
        calendar: {
          providers: calendarProviders,
          triggerSync: () => runSync(calendarSync.trigger),
        },
        googleLink: createGoogleLinkTickets(auth, {
          apiURL: environment.apiURL,
          webURL: environment.webURL,
        }),
        mcpBrowserHandoff: createMcpBrowserHandoff(auth, {
          apiURL: environment.apiURL,
          authorize: async (identity) => {
            await managedMcp.resolve(db, identity);
          },
          start: (input) => startOAuth(db, input),
          complete: (input) => completeOAuth(db, input),
        }),
        skillCatalogURL: environment.skillCatalogURL,
        fetchLinkTitles: environment.fetchLinkTitles,
        stripe,
        meetingSfu: createCloudflareSfu(environment.meetingSfu),
        meetingAnalyticsRole: environment.meetingAnalyticsRole,
        meetingIce: createMeetingIce(
          environment.meetingTurn,
          undefined,
          environment.meetingSfu.apiURL !== "https://rtc.live.cloudflare.com/v1",
        ),
      });
      const meetingSweeper = yield* createMeetingSweeper(services.meetings).pipe(
        Effect.provideService(Scope.Scope, lifecycle.workers),
      );
      const scopes = createScopes({
        rateLimiter,
        api: sessions.api,
        repositories,
      });
      const realtimeRoutes = createRealtimeRoutes(realtime.hub, environment.trustedOrigins);
      const fastE2eSeed = isFastE2eSeedEnabled(environment.databaseURL);
      const app = createApp({
        ready,
        rateLimiter,
        clientIpSource: environment.clientIpSource,
        auth,
        services,
        scopes,
        publish,
        pushPublicKey: environment.push.publicKey,
        trustedOrigins: environment.trustedOrigins,
        realtime: realtimeRoutes,
        e2eSeed: fastE2eSeed ? createE2eSeedRoutes(createE2eSeedService(db)) : undefined,
        measureWork: environment.measureWork,
        disableCompression: fastE2eSeed,
      });
      const push = yield* createPush({
        db,
        desktopActive: realtime.desktopActive,
        config: environment.push,
        webURL: environment.webURL,
      }).pipe(Effect.provideService(Scope.Scope, lifecycle.workers));
      const sharingMail = yield* createSharingMail({ db, mail, publish }).pipe(
        Effect.provideService(Scope.Scope, lifecycle.workers),
      );
      const calendarSync = yield* createCalendarSync({
        db,
        publish,
        providers: calendarProviders,
      }).pipe(Effect.provideService(Scope.Scope, lifecycle.workers));
      yield* realtime.start.pipe(Effect.provideService(Scope.Scope, lifecycle.workers));
      yield* Effect.promise(() => relayHub.start());
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            port: environment.port,
            websocket: realtimeRoutes.websocket,
            fetch: app.fetch,
          }),
        ),
        (listener) => Effect.promise(() => listener.stop(true)),
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.requests));
      console.log(`Substrate API listening on ${server.url}`);

      const runCleanupStep = <A>(label: string, work: () => Promise<A>) =>
        Effect.tryPromise({
          try: work,
          catch: (cause) => new BackgroundWorkError({ cause }),
        }).pipe(
          Effect.asVoid,
          Effect.catch(({ cause }) =>
            Effect.sync(() => {
              console.error(label, cause instanceof Error ? cause.name : "Unknown error");
            }),
          ),
        );
      yield* createWakeLoop(
        runCleanupStep("Storage cleanup failed", () => services.files.cleanup()).pipe(
          Effect.andThen(runCleanupStep("Record cleanup failed", () => pruneRecords(db))),
        ),
        { backstopMs: 60 * 60_000 },
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.workers));

      // Without Stripe nobody can pay, so no locked workspace is ever deleted.
      if (stripe)
        yield* createOrganizationDeletionLoop({
          enabled: environment.deleteLockedOrganizations,
          deletion: createOrganizationDeletion({
            db,
            purge: services.organizationPurge,
            mail: billingMail,
          }),
        }).pipe(Effect.provideService(Scope.Scope, lifecycle.workers));

      yield* createWakeLoop(
        Effect.tryPromise({
          try: async () => {
            await publish(await fireReviews(db));
          },
          catch: (cause) => new BackgroundWorkError({ cause }),
        }),
        {
          backstopMs: 10 * 60_000,
          reportFailure: ({ cause }) =>
            console.error(
              "Subscription review scheduling failed",
              cause instanceof Error ? cause.name : "Unknown error",
            ),
        },
      ).pipe(Effect.provideService(Scope.Scope, lifecycle.workers));
    }),
  {
    reportFailure: (phase, cause) => {
      console.error(`Server ${phase} shutdown failed`, Cause.pretty(cause));
      process.exitCode = 1;
    },
  },
);

const exit = await Effect.runPromiseExit(program);
if (Exit.isFailure(exit)) {
  console.error("Server startup failed", Cause.pretty(exit.cause));
  process.exitCode = 1;
}
