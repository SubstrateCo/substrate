import {
  claimDeletion,
  createStorageRepository,
  measureDatabaseWork,
  markComplimentary,
  type ScheduledPurge,
} from "@substrate/database/trusted";

import {
  member,
  organization,
  organizationBilling,
  user,
} from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { backendOf, untilBlockedBy } from "../../../../../packages/database/src/testing/locks";
import { setupPurgeRuntime } from "../../../../../packages/database/src/testing/purge-runtime";
import { MailDeliveryError } from "../../mail/errors";
import type { WorkspaceDeletionNotice } from "../../mail/messages";
import type { BillingMail } from "../../mail/service";
import { effectClock } from "../../shared/test-support";
import { createFileDeletionService } from "../files/deletion";
import { createMeetingIce } from "../meetings/ice/turn";
import { createDisabledMeetingSfu } from "../meetings/sfu/sfu";
import { createOrganizationPurgeService } from "../organizations/purge-service";
import { createOrganizationDeletion } from "./deletion";
import { createOrganizationDeletionLoop } from "./deletion-loop";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

const f = setupDatabase();
const runtime = setupPurgeRuntime();
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const start = Date.parse("2026-12-01T00:00:00.000Z");
const at = (ms: number) => new Date(start + ms);

type Sent = { kind: keyof BillingMail; to: string; at: number; notice?: WorkspaceDeletionNotice };

interface MailState {
  /** How many of the next sends throw. */
  failures: number;
  /** Runs before each send, as a slow mail server would. */
  onSend?: () => Promise<void>;
}

/** A mailer that records what it sends; `failures` makes the next sends throw. */
function fakeMail(now: () => number) {
  const sent: Sent[] = [];
  const state: MailState = { failures: 0 };
  const record = (entry: Sent) =>
    Effect.tryPromise({
      try: async () => {
        await state.onSend?.();
        if (state.failures > 0) {
          state.failures--;
          throw new Error("SMTP unavailable");
        }
        sent.push(entry);
      },
      catch: (cause) => new MailDeliveryError({ cause }),
    });
  const mail: BillingMail = {
    workspaceLocked: (to, notice) => record({ kind: "workspaceLocked", to, at: now(), notice }),
    deletionWarning: (to, notice) => record({ kind: "deletionWarning", to, at: now(), notice }),
    workspaceDeleted: (to) => record({ kind: "workspaceDeleted", to, at: now() }),
  };
  return { mail, sent, state };
}

async function harness(
  options: {
    enabled?: boolean;
    failPurge?: Set<string>;
    release?: () => Promise<void>;
  } = {},
) {
  let idle = Effect.void;
  const clock = await effectClock(start, () => idle);
  const { mail, sent, state } = fakeMail(clock.now);
  const purged: string[] = [];
  const purgeService = createOrganizationPurgeService({
    db: runtime().db,
    publish: async (committed) => committed.result,
    storage: { removePrefix: async () => {} },
    deletion: createFileDeletionService({
      storage: { removeMany: async (keys) => keys },
      repository: createStorageRepository(f.db),
    }),
    candidates: createStorageRepository(f.db),
    sfu: createDisabledMeetingSfu(),
    ice: createMeetingIce(),
    releaseExternalAccounts: options.release ?? (async () => {}),
  });
  const purge = {
    async purge(organizationId: string, guard?: ScheduledPurge) {
      if (options.failPurge?.has(organizationId)) throw new Error("Storage unavailable.");
      const result = await purgeService.purge(organizationId, guard);
      purged.push(organizationId);
      return result;
    },
  };
  const deletion = createOrganizationDeletion({ db: f.db, purge, mail, now: clock.now });
  return {
    clock,
    async start() {
      const loop = await clock.run(
        createOrganizationDeletionLoop({ deletion, enabled: options.enabled ?? true }),
      );
      idle = loop.idle;
      await clock.run(idle);
      return clock.stop;
    },
    deletion,
    mail,
    sent,
    state,
    purged,
    purge,
    [Symbol.asyncDispose]: clock.stop,
  };
}

const exists = async (organizationId = f.orgA) =>
  (await f.db.select().from(organization).where(eq(organization.id, organizationId))).length > 0;
const billing = async (organizationId = f.orgA) =>
  (
    await f.db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organizationId, organizationId))
  )[0];
const kinds = (sent: Sent[]) => sent.map(({ kind, to, at }) => ({ kind, to, at }));

/** Organization A: locked since `lockedAt`, both mails sent, so its purge is due at `lockedAt` + 7 days. */
async function warned(organizationId: string, lockedAt: Date) {
  await f.db.insert(organizationBilling).values({
    organizationId,
    trialEndsAt: lockedAt,
    notifiedLockAt: lockedAt,
    finalWarningSentAt: new Date(lockedAt.getTime() + 5 * day),
  });
}

test("a trial that never paid: the owner is told, warned on day 5, and the workspace is purged on day 7, not a second sooner", async () => {
  const trialEnd = at(-30 * minute);
  await f.db.insert(organizationBilling).values({ organizationId: f.orgA, trialEndsAt: trialEnd });
  await using h = await harness();
  const stop = await h.start();
  await h.clock.settle();
  expect(h.clock.pending()).toEqual([trialEnd.getTime() + hour]);
  await h.clock.advance(2 * hour);
  const deletionDueAt = new Date(trialEnd.getTime() + 7 * day);
  expect(h.sent).toEqual([
    {
      kind: "workspaceLocked",
      to: "alice@example.com",
      at: trialEnd.getTime() + hour,
      notice: { organizationName: "A", reason: "trial_ended", deletionAt: deletionDueAt },
    },
  ]);
  await h.clock.advance(5 * day - 2 * hour);
  expect(kinds(h.sent).at(-1)).toEqual({
    kind: "deletionWarning",
    to: "alice@example.com",
    at: trialEnd.getTime() + 5 * day,
  });
  expect(h.sent.at(-1)!.notice!.deletionAt).toEqual(deletionDueAt);
  await h.clock.advance(deletionDueAt.getTime() - 1000 - h.clock.now());
  expect(await exists()).toBe(true);
  expect(h.clock.pending()).toContain(deletionDueAt.getTime());
  await h.clock.advance(1000);
  await stop();
  expect(h.purged).toEqual([f.orgA]);
  expect(await exists()).toBe(false);
  expect(await exists(f.orgB)).toBe(true);
  expect(kinds(h.sent).at(-1)).toEqual({
    kind: "workspaceDeleted",
    to: "alice@example.com",
    at: deletionDueAt.getTime(),
  });
  expect(new Set(h.sent.map(({ to }) => to))).toEqual(new Set(["alice@example.com"]));
  expect((await f.db.select().from(user).where(eq(user.id, "bob"))).length).toBe(1);
});

test("a paid subscription that ended: the final warning comes on day 28 and the purge on day 30", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: at(-60 * day),
    subscriptionStatus: "canceled",
    subscriptionEndedAt: at(0),
    everPaid: true,
  });
  await using h = await harness();
  const stop = await h.start();
  await h.clock.advance(30 * day);
  await stop();
  expect(kinds(h.sent)).toEqual([
    { kind: "workspaceLocked", to: "alice@example.com", at: start + hour },
    { kind: "deletionWarning", to: "alice@example.com", at: start + 28 * day },
    { kind: "workspaceDeleted", to: "alice@example.com", at: start + 30 * day },
  ]);
  expect(h.sent[0]!.notice!.reason).toBe("subscription_ended");
  expect(h.sent[0]!.notice!.deletionAt).toEqual(at(30 * day));
});

test("a payment that lands after the schedule found the organization stops its purge", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness();
  const { organizationIds } = await h.deletion.due(start, hour);
  expect(organizationIds).toEqual([f.orgA]);
  await f.db
    .update(organizationBilling)
    .set({ subscriptionStatus: "active" })
    .where(eq(organizationBilling.organizationId, f.orgA));
  expect(await h.deletion.process(f.orgA)).toBe("not_due");
  expect(await exists()).toBe(true);
  expect(h.sent).toEqual([]);
  expect((await billing())!.deletionLeaseUntil).toBeNull();
});

test("a complimentary mark that lands after the schedule found the organization stops its purge", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness();
  expect((await h.deletion.due(start, hour)).organizationIds).toEqual([f.orgA]);
  await markComplimentary(f.db, f.orgA, { until: null, note: "Partner" });
  expect(await h.deletion.process(f.orgA)).toBe("not_due");
  expect(await exists()).toBe(true);
  expect(h.purged).toEqual([]);
});

test("payment during external cleanup stops row deletion and deleted mail", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness({
    release: async () => {
      await f.db.update(organizationBilling).set({ subscriptionStatus: "active" });
    },
  });
  expect(await h.deletion.process(f.orgA)).toBe("not_due");
  expect(await exists()).toBe(true);
  expect((await billing())!.deletionLeaseUntil).toBeNull();
  expect(h.sent).toEqual([]);
});

test("a payment during row deletion rolls back earlier batches and suppresses deleted mail", async () => {
  await warned(f.orgA, at(-7 * day));
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const sent = await alice.sendMessage(dm.id, "Must survive");
  await f.db.update(user).set({ lastOrganizationId: f.orgA }).where(eq(user.id, "alice"));
  await using h = await harness();
  let processing!: ReturnType<typeof h.deletion.process>;
  await f.db.transaction(async (tx) => {
    // Account cleanup follows the message batches. Hold it until the payment commits.
    await tx.execute(sql`UPDATE "user" SET last_organization_id = ${f.orgA} WHERE id = 'alice'`);
    const holder = await backendOf(tx);
    processing = h.deletion.process(f.orgA);
    await untilBlockedBy(holder, processing);
    await tx
      .update(organizationBilling)
      .set({ subscriptionStatus: "active" })
      .where(eq(organizationBilling.organizationId, f.orgA));
  });
  expect(await processing).toBe("not_due");
  expect(await exists()).toBe(true);
  expect((await alice.listMessages(dm.id)).map((m) => m.id)).toContain(sent.id);
  expect(h.sent).toEqual([]);
});

test("lease takeover during external cleanup preserves the new owner's lease and rows", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness({
    release: async () => {
      await claimDeletion(f.db, f.orgA, at(hour), at(2 * hour));
    },
  });
  expect(await h.deletion.process(f.orgA)).toBe("busy");
  expect((await billing())!.deletionLeaseUntil).toEqual(at(2 * hour));
  expect(h.sent).toEqual([]);
});

test("a sender that lost its lease cannot report a recorded notice", async () => {
  await f.db.insert(organizationBilling).values({ organizationId: f.orgA, trialEndsAt: at(-day) });
  await using h = await harness();
  h.state.onSend = async () => {
    await claimDeletion(f.db, f.orgA, at(hour), at(2 * hour));
  };
  expect(await h.deletion.process(f.orgA)).toBe("busy");
  expect(await billing()).toMatchObject({ notifiedLockAt: null, deletionLeaseUntil: at(2 * hour) });
});

test("an organization without an owner is neither mailed nor purged", async () => {
  await warned(f.orgA, at(-7 * day));
  await f.db.update(member).set({ role: "member" }).where(eq(member.organizationId, f.orgA));
  await using h = await harness();
  expect(await h.deletion.process(f.orgA)).toBe("failed");
  expect(await exists()).toBe(true);
  expect(h.sent).toEqual([]);
  expect(h.purged).toEqual([]);
});

test("a paid organization drops its failed deletion retry instead of scheduling it forever", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness({ failPurge: new Set([f.orgA]) });
  expect(await h.deletion.process(f.orgA)).toBe("failed");
  expect(h.deletion.nextRetry()).toBe(start + minute);
  await f.db
    .update(organizationBilling)
    .set({ subscriptionStatus: "active" })
    .where(eq(organizationBilling.organizationId, f.orgA));
  expect((await h.deletion.due(start + minute, hour)).organizationIds).toEqual([]);
  expect(h.deletion.nextRetry()).toBeUndefined();
});

test("a slow final-warning send starts the two-day purge delay after delivery", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: at(-10 * day),
    notifiedLockAt: at(-10 * day),
  });
  let now = start;
  const deliveryMs = 5 * minute;
  const { mail, state } = fakeMail(() => now);
  state.onSend = async () => {
    now += deliveryMs;
  };
  const purged: string[] = [];
  const deletion = createOrganizationDeletion({
    db: f.db,
    now: () => now,
    mail,
    purge: {
      purge: async (id) => {
        purged.push(id);
        return { objectsRemoved: true };
      },
    },
  });
  expect(await deletion.process(f.orgA)).toBe("notified");
  expect((await billing())!.finalWarningSentAt).toEqual(at(deliveryMs));
  now = start + 2 * day;
  expect(await deletion.process(f.orgA)).toBe("not_due");
  expect(purged).toEqual([]);
  now += deliveryMs;
  expect(await deletion.process(f.orgA)).toBe("purged");
  expect(purged).toEqual([f.orgA]);
});

test("without a final warning there is no purge: it is sent first, and the purge waits 2 days after it", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: at(-10 * day),
    notifiedLockAt: at(-10 * day),
  });
  await using h = await harness();
  const stop = await h.start();
  await h.clock.settle();
  expect(await exists()).toBe(true);
  expect(kinds(h.sent)).toEqual([{ kind: "deletionWarning", to: "alice@example.com", at: start }]);
  expect(h.sent[0]!.notice!.deletionAt).toEqual(at(2 * day));
  await h.clock.advance(2 * day - 1000);
  expect(await exists()).toBe(true);
  await h.clock.advance(1000);
  await stop();
  expect(await exists()).toBe(false);
});

test("while mail is down, mails are retried with backoff and the purge waits; nothing is skipped", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: at(-10 * day),
    notifiedLockAt: at(-10 * day),
  });
  await using h = await harness();
  h.state.failures = 1_000;
  const stop = await h.start();
  await h.clock.advance(3 * day);
  expect(await exists()).toBe(true);
  expect(h.sent).toEqual([]);
  const lease = (await billing())!.deletionLeaseUntil!.getTime();
  expect(lease - h.clock.now()).toBeLessThanOrEqual(hour);
  expect(lease).toBeGreaterThan(h.clock.now());
  h.state.failures = 0;
  await h.clock.advance(hour);
  const warning = h.sent.find(({ kind }) => kind === "deletionWarning")!;
  expect(warning).toBeDefined();
  await h.clock.advance(2 * day - 1000 - (h.clock.now() - warning.at));
  expect(await exists()).toBe(true);
  await h.clock.advance(1000);
  await stop();
  expect(await exists()).toBe(false);
  expect(h.sent.map(({ kind }) => kind)).toEqual(["deletionWarning", "workspaceDeleted"]);
});

test("a failed deleted mail is retried after the purge", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness();
  h.state.failures = 2;
  const stop = await h.start();
  await h.clock.settle();
  expect(await exists()).toBe(false);
  expect(h.sent).toEqual([]);
  await h.clock.advance(minute);
  expect(h.deletion.nextRetry()).toBe(start + 3 * minute);
  await h.clock.advance(2 * minute);
  await stop();
  expect(kinds(h.sent)).toEqual([
    { kind: "workspaceDeleted", to: "alice@example.com", at: start + 3 * minute },
  ]);
  expect(h.deletion.nextRetry()).toBeUndefined();
});

test("each mail goes out once per lock period, and again in a new lock period", async () => {
  await f.db.insert(organizationBilling).values({ organizationId: f.orgA, trialEndsAt: at(0) });
  await using h = await harness();
  const stop = await h.start();
  await h.clock.advance(4 * day);
  expect(h.sent.map(({ kind }) => kind)).toEqual(["workspaceLocked"]);
  await f.db
    .update(organizationBilling)
    .set({ subscriptionStatus: "active", everPaid: true })
    .where(eq(organizationBilling.organizationId, f.orgA));
  await h.clock.advance(10 * day);
  await f.db
    .update(organizationBilling)
    .set({ subscriptionStatus: "canceled", subscriptionEndedAt: at(14 * day) })
    .where(eq(organizationBilling.organizationId, f.orgA));
  await h.clock.advance(2 * hour);
  await stop();
  expect(h.sent.map(({ kind }) => kind)).toEqual(["workspaceLocked", "workspaceLocked"]);
  expect(h.sent[1]!.notice).toEqual({
    organizationName: "A",
    reason: "subscription_ended",
    deletionAt: at(44 * day),
  });
  expect((await billing())!.notifiedLockAt).toEqual(at(14 * day));
});

test("a failing purge does not hold up another organization, and is retried", async () => {
  await warned(f.orgA, at(-7 * day));
  await warned(f.orgB, at(-7 * day));
  const failPurge = new Set([f.orgA]);
  await using h = await harness({ failPurge });
  const stop = await h.start();
  await h.clock.settle();
  expect(h.purged).toEqual([f.orgB]);
  expect(await exists()).toBe(true);
  expect(kinds(h.sent)).toEqual([
    { kind: "workspaceDeleted", to: "outside@example.com", at: start },
  ]);
  failPurge.clear();
  await h.clock.advance(minute);
  await stop();
  expect(h.purged).toEqual([f.orgB, f.orgA]);
  expect(await exists()).toBe(false);
});

test("a retry beyond the first page keeps its backoff while the loop drains earlier notices", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness({ failPurge: new Set([f.orgA]) });
  expect(await h.deletion.process(f.orgA)).toBe("failed");
  await h.clock.advance(minute);
  const ids = Array.from({ length: 6 }, (_, i) => `earlier-${i}`);
  await f.db.insert(organization).values(ids.map((id) => ({ id, name: id, slug: id })));
  await f.db
    .insert(member)
    .values(ids.map((id) => ({ id, organizationId: id, userId: "alice", role: "owner" })));
  await f.db
    .insert(organizationBilling)
    .values(ids.map((organizationId) => ({ organizationId, trialEndsAt: at(-day) })));
  const stop = await h.start();
  expect(h.sent).toHaveLength(5);
  await h.clock.advance(1_000);
  expect(h.sent).toHaveLength(6);
  expect((await billing())!.deletionLeaseUntil).toEqual(at(3 * minute + 1_000));
  await stop();
});

test("with the kill switch off, nothing is mailed or purged and the database is not read", async () => {
  await warned(f.orgA, at(-7 * day));
  await using h = await harness({ enabled: false });
  const { statements } = await measureDatabaseWork(async () => {
    const stop = await h.start();
    await h.clock.advance(30 * day);
    await stop();
  });
  expect(statements).toBe(0);
  expect(h.sent).toEqual([]);
  expect(await exists()).toBe(true);
});

test("two instances at once send one mail and purge once", async () => {
  await f.db.insert(organizationBilling).values({ organizationId: f.orgA, trialEndsAt: at(-day) });
  await using first = await harness();
  await using second = await harness();
  const reached = Promise.withResolvers<void>();
  const slow = Promise.withResolvers<void>();
  first.state.onSend = async () => {
    first.state.onSend = undefined;
    reached.resolve();
    await slow.promise;
  };
  const sending = first.deletion.process(f.orgA);
  await reached.promise;
  expect(await second.deletion.process(f.orgA)).toBe("busy");
  slow.resolve();
  expect(await sending).toBe("notified");
  expect(first.sent.length + second.sent.length).toBe(1);

  await f.db.delete(organizationBilling);
  await warned(f.orgA, at(-7 * day));
  const results = await Promise.all([first, second].map((h) => h.deletion.process(f.orgA)));
  expect(results.toSorted()).toEqual(["busy", "purged"]);
  expect([...first.purged, ...second.purged]).toEqual([f.orgA]);
  expect([...first.sent, ...second.sent].map(({ kind }) => kind)).toEqual([
    "workspaceLocked",
    "workspaceDeleted",
  ]);
});

test("a run with nothing due is one read-only statement and opens no transaction", async () => {
  await f.db.insert(organizationBilling).values([
    { organizationId: f.orgA, trialEndsAt: at(-day), notifiedLockAt: at(-day) },
    { organizationId: f.orgB, complimentary: true },
  ]);
  await using h = await harness();
  const { statements, result: pending } = await measureDatabaseWork(async () => {
    const stop = await h.start();
    await h.clock.settle();
    const timers = h.clock.pending();
    await stop();
    return timers;
  });
  expect(statements).toBe(1);
  expect(h.sent).toEqual([]);
  expect(pending).toEqual([start + hour]);
});
