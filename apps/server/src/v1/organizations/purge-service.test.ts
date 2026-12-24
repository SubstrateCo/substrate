import { previewObjectKey } from "@substrate/database/storage";
import { createStorageRepository } from "@substrate/database/trusted";

import { createMeetingRepository } from "../../../../../packages/database/src/features/meetings/repository";
import {
  meetingUsageSessions,
  organization,
  organizationBilling,
  storageCandidates,
} from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { organizationPurgeFixture } from "../../../../../packages/database/src/testing/organization-purge";
import type { CommittedPublisher } from "../../shared/committed";
import { createBillingAccountRelease } from "../billing/purge";
import { createMeetingIce, type MeetingIce } from "../meetings/ice/turn";
import { createCloudflareSfu, createDisabledMeetingSfu } from "../meetings/sfu/sfu";
import { createOrganizationPurgeService } from "./purge-service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

function harness(
  releaseExternalAccounts?: (organizationId: string) => Promise<void>,
  missingMedia?: "sfu" | "ice",
) {
  const removedPrefixes: string[] = [];
  const removed: string[] = [];
  const revoked: string[] = [];
  const closedSessions: string[] = [];
  const state = {
    failPrefix: false,
    failRevoke: false,
    prefixes: removedPrefixes,
    removed,
    revoked,
    closedSessions,
  };
  const ice: MeetingIce = {
    canRevoke: true,
    issue: async () => ({ iceServers: [] }),
    revoke: async (username) => {
      if (state.failRevoke) throw new Error("Relay unavailable.");
      state.revoked.push(username);
    },
  };
  const sfu = createCloudflareSfu({ appId: "test", appSecret: "test" }, async (url, init) => {
    const sessionId = /\/sessions\/([^/]+)/.exec(url)![1]!;
    if (init?.method === "GET") return Response.json({ tracks: [{ mid: "0", status: "active" }] });
    state.closedSessions.push(sessionId);
    return Response.json({
      tracks: [{ mid: "0" }],
      sessionDescription: { type: "answer", sdp: "answer" },
    });
  });
  const publish: CommittedPublisher = async (committed) => committed.result;
  const service = createOrganizationPurgeService({
    db: f.db,
    publish,
    storage: {
      async removePrefix(prefix) {
        if (state.failPrefix) throw new Error("Storage unavailable.");
        state.prefixes.push(prefix);
      },
      async removeMany(keys) {
        state.removed.push(...keys);
        return keys;
      },
    },
    candidates: createStorageRepository(f.db),
    sfu: missingMedia === "sfu" ? createDisabledMeetingSfu() : sfu,
    ice: missingMedia === "ice" ? createMeetingIce() : ice,
    releaseExternalAccounts: releaseExternalAccounts ?? (async () => {}),
  });
  return { state, service };
}

const candidates = async () =>
  (await f.db.select().from(storageCandidates)).map((row) => row.objectKey).sort();
const organizationExists = async () =>
  (await f.db.select().from(organization).where(eq(organization.id, f.orgA))).length > 0;
const prefixes = [
  `objects/organizations/${f.orgA}/`,
  `temporary/organizations/${f.orgA}/`,
  `previews/objects/organizations/${f.orgA}/`,
];

test("a purge releases the call media, then deletes the rows and every object", async () => {
  const fixture = await organizationPurgeFixture(f);
  const { state, service } = harness();

  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });

  expect(await organizationExists()).toBe(false);
  expect(state.revoked.sort()).toEqual(fixture.turnUsernames.sort());
  expect(state.closedSessions.sort()).toEqual(fixture.providerSessionIds.sort());
  expect(state.prefixes).toEqual(prefixes);
  expect(state.removed).toEqual(expect.arrayContaining(fixture.pictureKeys));
  expect(state.removed).toEqual(expect.arrayContaining(fixture.pictureKeys.map(previewObjectKey)));
  expect(state.removed).not.toContain(fixture.files.avatar.objectKey);
  expect(state.removed).not.toContain(fixture.files.fileB.objectKey);
  expect(await candidates()).toEqual([]);
  expect(
    await f.db
      .select({
        sessionId: meetingUsageSessions.sessionId,
        endedAt: meetingUsageSessions.endedAt,
      })
      .from(meetingUsageSessions)
      .where(eq(meetingUsageSessions.organizationId, f.orgB)),
  ).toEqual(
    expect.arrayContaining([
      { sessionId: "sfu-b-in-a", endedAt: expect.any(Date) },
      { sessionId: "sfu-b-host", endedAt: null },
      { sessionId: "sfu-b-joins-a-start", endedAt: expect.any(Date) },
    ]),
  );
}, 60_000);

test("a release that fails stops the purge before any row goes", async () => {
  const fixture = await organizationPurgeFixture(f);
  const { state, service } = harness();
  state.failRevoke = true;

  expect(await service.purge(f.orgA).catch((error: Error) => error.message)).toBe(
    "Meeting media of the organization could not be released.",
  );
  expect(await organizationExists()).toBe(true);
  expect(state.prefixes).toEqual([]);

  state.failRevoke = false;
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(await organizationExists()).toBe(false);
  expect(state.revoked.sort()).toEqual(fixture.turnUsernames.sort());
});

test("media admitted after the first release is still closed when the organization is purged", async () => {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Late call",
    private: true,
  });
  const meetings = createMeetingRepository(f.db, { userId: "alice", organizationId: f.orgA });
  await meetings.enable(channel.id);
  const { state, service } = harness(async () => {
    const joined = await meetings.join(channel.id, "turn-late", undefined, undefined, 15);
    const input = {
      organizationId: f.orgA,
      conversationId: channel.id,
      callId: joined.snapshot.call!.id,
      participantId: joined.participantId,
    };
    const reserved = await meetings.reserve(input, "connect", undefined, "send");
    await meetings.attachSession(reserved.connection.id, reserved.operationId, "sfu-late", "test");
    await meetings.finish(
      { ...input, connectionId: reserved.connection.id },
      reserved.operationId,
      [],
      false,
    );
  });
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(await organizationExists()).toBe(false);
  expect(state.revoked).toEqual(["turn-late"]);
  expect(state.closedSessions).toEqual(["sfu-late"]);
});

test.each(["sfu", "ice"] as const)(
  "a purge retains provider references when %s configuration has been removed",
  async (missing) => {
    await organizationPurgeFixture(f);
    const { state, service } = harness(undefined, missing);

    expect(
      await service.purge(f.orgA).then(
        () => false,
        () => true,
      ),
    ).toBe(true);
    expect(await organizationExists()).toBe(true);
    expect(state.prefixes).toEqual([]);
  },
);

test("external accounts are released while the rows remain, and a failure stops the purge", async () => {
  await organizationPurgeFixture(f);
  const seen: boolean[] = [];
  let fail = true;
  const { service } = harness(async () => {
    seen.push(await organizationExists());
    if (fail) throw new Error("Billing provider unavailable.");
  });

  expect(await service.purge(f.orgA).catch((error: Error) => error.message)).toBe(
    "Billing provider unavailable.",
  );
  expect(await organizationExists()).toBe(true);

  fail = false;
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(await organizationExists()).toBe(false);
  expect(seen).toEqual([true, true]);
});

test("disabled billing cannot discard an organization's stored Stripe references", async () => {
  await organizationPurgeFixture(f);
  const { state, service } = harness(createBillingAccountRelease(f.db, undefined));

  expect(await service.purge(f.orgA).catch((error: Error) => error.message)).toContain(
    "Stripe must be configured",
  );
  expect(await organizationExists()).toBe(true);
  expect(state.prefixes).toEqual([]);
  const [billing] = await f.db
    .select({
      customer: organizationBilling.stripeCustomerId,
      subscription: organizationBilling.stripeSubscriptionId,
    })
    .from(organizationBilling)
    .where(eq(organizationBilling.organizationId, f.orgA));
  expect(billing).toEqual({ customer: "cus_a", subscription: "sub_a" });
});

test("disabled providers permit purging an organization without external resources", async () => {
  const removedPrefixes: string[] = [];
  const service = createOrganizationPurgeService({
    db: f.db,
    publish: async (committed) => committed.result,
    candidates: createStorageRepository(f.db),
    storage: {
      removeMany: async (keys) => keys,
      removePrefix: async (prefix) => {
        removedPrefixes.push(prefix);
      },
    },
    sfu: createDisabledMeetingSfu(),
    ice: createMeetingIce(),
    releaseExternalAccounts: createBillingAccountRelease(f.db, undefined),
  });

  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(await organizationExists()).toBe(false);
  expect(removedPrefixes).toEqual(prefixes);
});

test("objects that storage keeps stay recorded for the storage cleanup", async () => {
  const fixture = await organizationPurgeFixture(f);
  const { state, service } = harness();
  state.failPrefix = true;

  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: false });

  expect(await organizationExists()).toBe(false);
  expect(await candidates()).toEqual(
    expect.arrayContaining([
      fixture.files.fileA.objectKey,
      fixture.temporaryKey,
      ...fixture.pictureKeys,
    ]),
  );
});
