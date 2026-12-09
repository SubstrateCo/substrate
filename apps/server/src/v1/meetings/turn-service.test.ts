import type { ServiceResult } from "@substrate/contracts/result";
import { ConflictError } from "@substrate/database";

import { meetingEndpoints } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createMeetingIce } from "./ice/turn";
import { createMeetingService } from "./service";
import { createCloudflareSfu } from "./sfu/sfu";
import { expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";
import { z } from "zod";

const f = setupDatabase();
function value<T>(result: ServiceResult<T>) {
  if (!result.success) throw new Error(result.error.code);
  return result.data;
}

async function fixture(configured = true) {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "TURN",
    private: true,
    emails: ["bob@example.com"],
  });
  const scope = async (userId: string) => ({
    ...scopeFixture(),
    userId,
    organizationId: f.orgA,
    repositories: await f.forSession(userId),
  });
  const alice = await scope("alice");
  const bob = await scope("bob");
  let issued = 0;
  let failIssue = false;
  let failRevoke = false;
  let failedUsername: string | undefined;
  let gone = false;
  const active = new Set<string>();
  const revoked: string[] = [];
  const request = mock(async (url: string) => {
    if (url.endsWith("/generate-ice-servers")) {
      if (failIssue) return new Response(null, { status: 500 });
      const username = `turn-${++issued}`;
      active.add(username);
      return Response.json({
        iceServers: [{ urls: ["turn:relay.test"], username, credential: "private-password" }],
      });
    }
    const username = /credentials\/([^/]+)\/revoke$/.exec(url)?.[1];
    if (!username) throw new Error("Unexpected TURN request.");
    revoked.push(username);
    let status = 204;
    if (gone) status = 404;
    if (failRevoke || failedUsername === username) status = 500;
    if (status === 204 || status === 404) active.delete(username);
    return new Response(null, { status });
  });
  const ice = createMeetingIce(
    configured ? { keyId: "key", apiToken: "secret" } : undefined,
    request,
    !configured,
  );
  const service = createMeetingService({
    db: f.db,
    publish: async (committed) => committed.result,
    sfu: createCloudflareSfu({ appId: "test", appSecret: "test" }),
    ice,
  });
  const target = { organizationId: f.orgA, conversationId: channel.id };
  value(await service.enable(alice, target));
  const joined = value(await service.join(alice, target));
  const a = { ...target, callId: joined.snapshot.call!.id, participantId: joined.participantId };
  const endpoint = async (id = a.participantId) =>
    (await f.db.select().from(meetingEndpoints).where(eq(meetingEndpoints.id, id)))[0]!;
  return {
    alice,
    bob,
    service,
    target,
    joined,
    a,
    endpoint,
    request,
    revoked,
    active,
    issued: () => issued,
    failIssue: (fail: boolean) => {
      failIssue = fail;
    },
    failRevokeFor: (username?: string) => {
      failedUsername = username;
    },
    failRevoke: (fail: boolean) => {
      failRevoke = fail;
    },
    gone: () => {
      gone = true;
    },
  };
}

test("join stores only the TURN username and snapshots never disclose it", async () => {
  const s = await fixture();
  expect((await s.endpoint()).turnUsername).toBe("turn-1");
  expect(s.joined.iceServers[0]).toMatchObject({
    username: "turn-1",
    credential: "private-password",
  });
  const snapshot = value(await s.service.snapshot(s.alice, s.target));
  const serialized = JSON.stringify(snapshot);
  expect(serialized).not.toContain("turn-1");
  expect(serialized).not.toContain("private-password");
});

test("TURN tags use the participant's organization rather than the shared call's host organization", async () => {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Cross-org TURN",
    private: true,
    emails: ["outside@example.com"],
  });
  const tags: string[] = [];
  const ice = createMeetingIce({ keyId: "key", apiToken: "secret" }, async (_url, init) => {
    tags.push(JSON.parse(z.string().parse(init?.body)).customIdentifier);
    return Response.json({
      iceServers: [{ urls: ["turn:relay.test"], username: "cross-user", credential: "private" }],
    });
  });
  const service = createMeetingService({
    db: f.db,
    publish: async (c) => c.result,
    sfu: createCloudflareSfu({ appId: "test", appSecret: "secret" }),
    ice,
  });
  const scope = {
    ...scopeFixture(),
    userId: "outsider",
    organizationId: f.orgB,
    repositories: await f.forSession("outsider", f.orgB),
  };
  const joined = value(
    await service.join(scope, { organizationId: f.orgB, conversationId: channel.id }),
  );
  expect(tags).toEqual([`org:${f.orgB}`]);
  expect(joined.snapshot.call?.id).toBeDefined();
});

test("failed admission revokes the newly issued credential without masking the error", async () => {
  const s = await fixture();
  const denied = {
    ...s.bob,
    repositories: {
      ...s.bob.repositories,
      meetings: {
        ...s.bob.repositories.meetings,
        join: async () => {
          throw new ConflictError("Admission changed.");
        },
      },
    },
  };
  expect(await s.service.join(denied, s.target)).toMatchObject({
    success: false,
    error: { code: "CONFLICT", message: "Admission changed." },
  });
  expect(s.revoked).toEqual(["turn-2"]);
  s.failRevoke(true);
  expect(await s.service.join(denied, s.target)).toMatchObject({
    success: false,
    error: { message: "Admission changed." },
  });
  expect(s.revoked).toEqual(["turn-2", "turn-3"]);
});

test("ICE is live-participant-only and replaces the bound credential", async () => {
  const s = await fixture();
  expect((await s.service.ice(s.bob, s.a)).success).toBe(false);
  expect((await s.service.ice(s.bob, { ...s.a, participantId: crypto.randomUUID() })).success).toBe(
    false,
  );
  expect(s.issued()).toBe(1);
  expect(s.revoked).toEqual([]);
  const rotated = value(await s.service.ice(s.alice, s.a));
  expect(rotated.iceServers[0]?.username).toBe("turn-2");
  expect(s.revoked).toEqual(["turn-1"]);
  expect([...s.active]).toEqual(["turn-2"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-2");
  value(await s.service.leave(s.alice, s.a));
  expect((await s.service.ice(s.alice, s.a)).success).toBe(false);
  expect(s.issued()).toBe(2);
});

test("failed ICE issuance preserves the live credential and its binding", async () => {
  const s = await fixture();
  s.failIssue(true);
  expect(await s.service.ice(s.alice, s.a)).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(s.revoked).toEqual([]);
  expect([...s.active]).toEqual(["turn-1"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-1");
  s.failIssue(false);
  const rotated = value(await s.service.ice(s.alice, s.a));
  expect(rotated.iceServers[0]?.username).toBe("turn-2");
  expect([...s.active]).toEqual(["turn-2"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-2");
});

test("failed old-credential revocation cleans up the replacement and retains the binding", async () => {
  const s = await fixture();
  s.failRevokeFor("turn-1");
  expect(await s.service.ice(s.alice, s.a)).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(s.issued()).toBe(2);
  expect(s.revoked).toEqual(["turn-1", "turn-2"]);
  expect([...s.active]).toEqual(["turn-1"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-1");
  s.failRevokeFor();
  value(await s.service.ice(s.alice, s.a));
  expect([...s.active]).toEqual(["turn-3"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-3");
});

test("failed rotation storage revokes its newly issued credential", async () => {
  const s = await fixture();
  const changed = {
    ...s.alice,
    repositories: {
      ...s.alice.repositories,
      meetings: {
        ...s.alice.repositories.meetings,
        storeIce: async () => {
          throw new ConflictError("Endpoint changed.");
        },
      },
    },
  };
  expect(await s.service.ice(changed, s.a)).toMatchObject({
    success: false,
    error: { code: "CONFLICT" },
  });
  expect(s.revoked).toEqual(["turn-1", "turn-2"]);
  expect([...s.active]).toEqual([]);
  expect((await s.endpoint()).turnUsername).toBe("turn-1");
  value(await s.service.ice(s.alice, s.a));
  expect([...s.active]).toEqual(["turn-3"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-3");
});

test("competing ICE rotations revoke the losing replacement, not the winner", async () => {
  const s = await fixture();
  const ready = Promise.withResolvers<void>();
  let readers = 0;
  const competing = {
    ...s.alice,
    repositories: {
      ...s.alice.repositories,
      meetings: {
        ...s.alice.repositories.meetings,
        ice: async (input: typeof s.a) => {
          const result = await s.alice.repositories.meetings.ice(input);
          if (++readers === 2) ready.resolve();
          await ready.promise;
          return result;
        },
      },
    },
  };
  const results = await Promise.all([s.service.ice(competing, s.a), s.service.ice(competing, s.a)]);
  expect(results.filter((result) => result.success)).toHaveLength(1);
  expect(results.filter((result) => !result.success)).toMatchObject([
    { error: { code: "CONFLICT" } },
  ]);
  const winner = value(results.find((result) => result.success)!);
  const username = winner.iceServers[0]!.username!;
  expect((await s.endpoint()).turnUsername).toBe(username);
  expect([...s.active]).toEqual([username]);
  expect(s.issued()).toBe(3);
  expect(s.revoked).not.toContain(username);
});

test("ICE issuance limits reject rotation without revoking the bound credential", async () => {
  const s = await fixture();
  for (let i = 0; i < 9; i++) value(await s.service.ice(s.alice, s.a));
  expect(await s.service.ice(s.alice, s.a)).toMatchObject({
    success: false,
    error: { code: "RATE_LIMITED" },
  });
  expect(s.issued()).toBe(10);
  expect([...s.active]).toEqual(["turn-10"]);
  expect((await s.endpoint()).turnUsername).toBe("turn-10");
});

for (const operation of ["leave", "remove", "end", "expiry", "rejoin"] as const) {
  test(`${operation} revokes and clears the ended endpoint credential without SFU connections`, async () => {
    const s = await fixture();
    if (operation === "remove") {
      const bob = value(await s.service.join(s.bob, s.target));
      value(await s.service.remove(s.alice, { ...s.a, participantId: bob.participantId }));
      expect(s.revoked).toContain("turn-2");
      expect((await s.endpoint(bob.participantId)).turnUsername).toBeNull();
      return;
    }
    if (operation === "leave") value(await s.service.leave(s.alice, s.a));
    if (operation === "end") value(await s.service.end(s.alice, s.a));
    if (operation === "rejoin") value(await s.service.join(s.alice, s.target));
    if (operation === "expiry") {
      await f.db.update(meetingEndpoints).set({ heartbeatAt: new Date(Date.now() - 60_000) });
      await s.service.sweep();
      await s.service.cleanup();
    }
    expect(s.revoked).toContain("turn-1");
    expect((await s.endpoint()).turnUsername).toBeNull();
  });
}

test("failed cleanup keeps a durable username and retries; 404 completes it", async () => {
  const s = await fixture();
  s.failRevoke(true);
  value(await s.service.leave(s.alice, s.a));
  expect((await s.endpoint()).turnUsername).toBe("turn-1");
  s.failRevoke(false);
  s.gone();
  await s.service.cleanup();
  expect((await s.endpoint()).turnUsername).toBeNull();
  expect(s.revoked).toEqual(["turn-1", "turn-1"]);
});

test("membership revocation also leaves the username for durable relay cleanup", async () => {
  const s = await fixture();
  const bob = value(await s.service.join(s.bob, s.target));
  await s.alice.repositories.messaging.removeMember(s.target.conversationId, f.bob);
  expect((await s.endpoint(bob.participantId)).turnUsername).toBe("turn-2");
  await s.service.cleanup();
  expect((await s.endpoint(bob.participantId)).turnUsername).toBeNull();
  expect(s.revoked).toContain("turn-2");
});

test("unconfigured TURN stores nothing and join, ICE and cleanup never call the provider", async () => {
  const s = await fixture(false);
  expect((await s.endpoint()).turnUsername).toBeNull();
  expect(s.joined.iceServers).toEqual([]);
  expect(value(await s.service.ice(s.alice, s.a)).iceServers).toEqual([]);
  value(await s.service.leave(s.alice, s.a));
  await s.service.cleanup();
  expect(s.request).not.toHaveBeenCalled();
});
