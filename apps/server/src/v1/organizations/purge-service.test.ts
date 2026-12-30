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
import { setupPurgeRuntime } from "../../../../../packages/database/src/testing/purge-runtime";
import { rejection } from "../../../../../packages/database/src/testing/rejection";
import type { CommittedPublisher } from "../../shared/committed";
import { createBillingAccountRelease } from "../billing/purge";
import { createFileDeletionService } from "../files/deletion";
import { createMeetingIce, type MeetingIce } from "../meetings/ice/turn";
import { createCloudflareSfu, createDisabledMeetingSfu } from "../meetings/sfu/sfu";
import { createOrganizationPurgeService } from "./purge-service";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const runtime = setupPurgeRuntime();

function harness(
  releaseExternalAccounts?: (organizationId: string) => Promise<void>,
  missingMedia?: "sfu" | "ice",
) {
  const removedPrefixes: string[] = [];
  const removed: string[] = [];
  const revoked: string[] = [];
  const closedSessions: string[] = [];
  const state = {
    failPrefix: "",
    failRevoke: false,
    partialSession: "",
    retainedKey: "",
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
    const partial = state.partialSession === sessionId;
    const retry = partial && state.closedSessions.includes(sessionId);
    if (init?.method === "GET") {
      const tracks = [{ mid: "0", status: retry ? "inactive" : "active" }];
      if (partial) tracks.push({ mid: "1", status: "active" });
      return Response.json({ tracks });
    }
    state.closedSessions.push(sessionId);
    return Response.json({
      tracks: [{ mid: retry ? "1" : "0" }],
      sessionDescription: { type: "answer", sdp: "answer" },
    });
  });
  const publish: CommittedPublisher = async (committed) => committed.result;
  const storage = {
    async removePrefix(prefix: string) {
      if (state.failPrefix === prefix) throw new Error("Storage unavailable.");
      state.prefixes.push(prefix);
    },
    async removeMany(keys: string[]) {
      state.removed.push(...keys);
      return keys.filter((key) => key !== state.retainedKey);
    },
  };
  const repository = createStorageRepository(f.db);
  const service = createOrganizationPurgeService({
    db: runtime().db,
    publish,
    storage,
    candidates: repository,
    deletion: createFileDeletionService({ storage, repository }),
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

test.each(["binding", "permission"])(
  "an invalid workspace %s stops purge before meetings or external accounts change",
  async (failure) => {
    await organizationPurgeFixture(f);
    const released: string[] = [];
    const { state, service } = harness(async (org) => {
      released.push(org);
    });
    const calls = () =>
      f.db.execute(sql`SELECT id, ended_at, version FROM meeting_calls ORDER BY id`);
    const before = await calls();
    if (failure === "binding")
      await f.db.execute(sql`UPDATE public.workspace_schemas SET contacts_provisioned = false
      WHERE organization_id = ${f.orgA}`);
    else await f.db.execute(sql`REVOKE DELETE ON public.organization FROM ${runtime().role}`);
    try {
      expect((await rejection(service.purge(f.orgA))).message).toBe(
        "Workspace is not ready for purge: unsafe.",
      );
      expect(released).toEqual([]);
      expect(state.revoked).toEqual([]);
      expect(state.closedSessions).toEqual([]);
      expect(state.prefixes).toEqual([]);
      expect(state.removed).toEqual([]);
      expect([...(await calls())]).toEqual([...before]);
    } finally {
      if (failure === "binding")
        await f.db.execute(sql`UPDATE public.workspace_schemas SET contacts_provisioned = true
        WHERE organization_id = ${f.orgA}`);
      else await f.db.execute(sql`GRANT DELETE ON public.organization TO ${runtime().role}`);
    }
    expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
    expect(released).toEqual([f.orgA]);
  },
);

test("a completed purge retries storage without releasing accounts again", async () => {
  const released: string[] = [];
  const { service, state } = harness(async (org) => {
    released.push(org);
  });
  state.failPrefix = prefixes[0]!;
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: false });
  expect(await organizationExists()).toBe(false);
  state.failPrefix = "";
  state.prefixes.length = 0;
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(state.prefixes).toEqual(prefixes);
  expect(released).toEqual([f.orgA]);
});

test("purge rechecks the binding after external cleanup before deleting records", async () => {
  const { messages } = await organizationPurgeFixture(f);
  const { service } = harness(async (org) => {
    await f.db.execute(sql`UPDATE public.workspace_schemas SET contacts_provisioned = false
      WHERE organization_id = ${org}`);
  });
  const before = await candidates();
  try {
    await rejection(service.purge(f.orgA));
    expect(await candidates()).toEqual(before);
    expect(
      await f.db.execute(sql`SELECT FROM messaging_messages WHERE id = ${messages.rootOfAInB.id}`),
    ).toHaveLength(1);
  } finally {
    await f.db.execute(sql`UPDATE public.workspace_schemas SET contacts_provisioned = true
      WHERE organization_id = ${f.orgA}`);
  }
});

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

test("partial HTTP 200 close retains the session for retry", async () => {
  await organizationPurgeFixture(f);
  const { state, service } = harness();
  const id = "sfu-b-in-a";
  state.partialSession = id;
  expect((await rejection(service.purge(f.orgA))).message).toBe(
    "Meeting media of the organization could not be released.",
  );
  expect(await organizationExists()).toBe(true);
  expect(
    await f.db.execute(sql`SELECT FROM meeting_connections WHERE provider_session_id = ${id}`),
  ).toHaveLength(1);
  expect(
    await f.db
      .select({ endedAt: meetingUsageSessions.endedAt })
      .from(meetingUsageSessions)
      .where(eq(meetingUsageSessions.sessionId, id)),
  ).toEqual([{ endedAt: null }]);
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(state.closedSessions.filter((session) => session === id)).toHaveLength(2);
  expect(await organizationExists()).toBe(false);
});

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
  let admitted = false;
  const { state, service } = harness(async () => {
    if (admitted) return;
    admitted = true;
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
  state.partialSession = "sfu-late";
  expect((await rejection(service.purge(f.orgA))).message).toBe(
    "Meeting media of the organization could not be released.",
  );
  expect(await organizationExists()).toBe(true);
  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: true });
  expect(await organizationExists()).toBe(false);
  expect(state.revoked).toEqual(["turn-late", "turn-late"]);
  expect(state.closedSessions).toEqual(["sfu-late", "sfu-late"]);
});

test.each(["sfu", "ice"] as const)(
  "a purge retains provider references when %s configuration has been removed",
  async (missing) => {
    const fixture = await organizationPurgeFixture(f);
    const { state, service } = harness(undefined, missing);

    expect((await rejection(service.purge(f.orgA))).message).toBe(
      "Meeting media of the organization could not be released.",
    );
    expect(await organizationExists()).toBe(true);
    expect(state.prefixes).toEqual([]);
    const restored = harness();
    expect(await restored.service.purge(f.orgA)).toEqual({ objectsRemoved: true });
    expect(restored.state.revoked.sort()).toEqual(fixture.turnUsernames.sort());
    expect(restored.state.closedSessions.sort()).toEqual(fixture.providerSessionIds.sort());
    expect(await organizationExists()).toBe(false);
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
    db: runtime().db,
    publish: async (committed) => committed.result,
    candidates: createStorageRepository(f.db),
    deletion: createFileDeletionService({
      storage: { removeMany: async (keys) => keys },
      repository: createStorageRepository(f.db),
    }),
    storage: {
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

test("a failed prefix leaves candidates intact while other prefixes still finish", async () => {
  const fixture = await organizationPurgeFixture(f);
  const { state, service } = harness();
  state.failPrefix = prefixes[0]!;

  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: false });

  expect(await organizationExists()).toBe(false);
  expect(state.prefixes).toEqual(prefixes.slice(1));
  expect(state.removed).toEqual([]);
  expect(await candidates()).toEqual(
    expect.arrayContaining([
      fixture.files.fileA.objectKey,
      fixture.temporaryKey,
      ...fixture.pictureKeys,
    ]),
  );
});

test("purge retains a candidate when only its original was removed", async () => {
  const fixture = await organizationPurgeFixture(f);
  const { state, service } = harness();
  const original = fixture.pictureKeys[0]!;
  state.retainedKey = previewObjectKey(original);

  expect(await service.purge(f.orgA)).toEqual({ objectsRemoved: false });
  expect(await organizationExists()).toBe(false);
  expect(await candidates()).toEqual([original]);
});
