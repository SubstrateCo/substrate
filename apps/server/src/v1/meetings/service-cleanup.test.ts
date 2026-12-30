import { meetingConnections, meetingEndpoints } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { createMeetingIce } from "./ice/turn";
import { createMeetingService } from "./service";
import { createCloudflareSfu } from "./sfu/sfu";
import { meetingFixture, offer, value } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("a stalled TURN revoke does not block SFU cleanup and a failed revoke stays pending", async () => {
  const revoke = Promise.withResolvers<void>();
  const closing = Promise.withResolvers<void>();
  let issued = 0;
  const state = await fixture({
    ice: {
      canRevoke: true,
      issue: async () => {
        const username = `turn-${++issued}`;
        return { iceServers: [], username };
      },
      revoke: async () => revoke.promise,
    },
  });
  value(await state.publish());
  await state.alice.repositories.meetings.leave(state.a);
  state.interceptNext("/tracks/close", async () => {
    closing.resolve();
    return undefined;
  });
  const cleanup = state.service.cleanup();
  try {
    const progressed = await Promise.race([
      closing.promise.then(() => true),
      Bun.sleep(1_000).then(() => false),
    ]);
    expect(progressed).toBe(true);
  } finally {
    revoke.reject(new Error("TURN unavailable"));
    await cleanup;
  }
  const [endpoint] = await f.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, state.a.participantId));
  expect(endpoint).toMatchObject({ turnUsername: "turn-1" });
  expect([...state.sessions.values()].flat().every((track) => track.status === "inactive")).toBe(
    true,
  );
});

for (const action of ["leave", "end", "remove"] as const) {
  test(`${action} closes the participant's SFU media before returning`, async () => {
    const state = await fixture();
    let participantId = state.a.participantId;
    if (action === "remove") {
      participantId = state.b.participantId;
      value(
        await state.service.heartbeat(state.alice, {
          ...state.a,
          receiveAudio: true,
          receiveVideo: false,
          receiveScreen: false,
          demands: [{ participantId, kind: "audio" }],
        }),
      );
      const sender = value(
        await state.service.session(state.bob, { ...state.b, direction: "send" }),
      );
      value(
        await state.service.publish(state.bob, {
          ...state.b,
          connectionId: sender.connectionId,
          sessionDescription: offer(),
          tracks: [{ kind: "audio", mid: "0" }],
        }),
      );
    } else value(await state.publish());
    await f.db.update(meetingConnections).set({ cleanupAt: new Date(Date.now() + 60_000) });
    if (action === "leave") value(await state.service.leave(state.alice, state.a));
    else if (action === "end") value(await state.service.end(state.alice, state.a));
    else {
      value(await state.service.remove(state.alice, state.b));
    }
    const connections = await f.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.endpointId, participantId));
    expect(connections.every((connection) => connection.providerSessionId === null)).toBe(true);
    expect([...state.sessions.values()].flat().every((track) => track.status === "inactive")).toBe(
      true,
    );
  });
}

test("overlapping background passes inspect each retired session only once", async () => {
  const state = await fixture();
  value(await state.publish());
  await state.alice.repositories.meetings.leave(state.a);
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  state.interceptNext("", async () => {
    started.resolve();
    await resume.promise;
    return undefined;
  });
  const first = state.service.cleanupSfu();
  try {
    await started.promise;
    await state.service.cleanupSfu();
  } finally {
    resume.resolve();
    await first;
  }
  expect([...state.inspections.values()]).toEqual([1, 1]);
  expect([...state.sessions.values()].flat().every((t) => t.status === "inactive")).toBe(true);
});

test("SFU cleanup finishes sibling sessions and reports a publish failure without replaying writes", async () => {
  const state = await fixture();
  await state.alice.repositories.meetings.leave(state.a);
  const failure = new Error("Publish failed");
  let publications = 0;
  const service = createMeetingService({
    db: f.db,
    ice: createMeetingIce(),
    sfu: createCloudflareSfu({ appId: "test", appSecret: "test" }, async () =>
      Response.json({ tracks: [] }),
    ),
    publish: async (committed) => {
      if (++publications === 1) throw failure;
      return committed.result;
    },
  });
  const error = await service.cleanupSfu().catch((cause: unknown) => cause);
  expect(error).toBe(failure);
  expect(publications).toBe(2);
  const connections = await f.db.select().from(meetingConnections);
  expect(connections.map((connection) => connection.providerSessionId)).toEqual([null, null]);
});

test("TURN retries wait for each group of five and advance past a full pass of failures", async () => {
  const attempts = new Set<string>();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const state = await fixture({
    ice: {
      canRevoke: true,
      issue: async () => ({ iceServers: [] }),
      revoke: async (username) => {
        attempts.add(username);
        if (attempts.size === 1) await resume.promise;
        if (attempts.size === 5) started.resolve();
        throw new Error("Unavailable");
      },
    },
  });
  await f.db.insert(meetingEndpoints).values(
    Array.from({ length: 251 }, (_, i) => ({
      organizationId: f.orgA,
      actorOrganizationId: f.orgA,
      actorEntityId: f.alice,
      callId: state.a.callId,
      endedAt: new Date(),
      turnUsername: `failed-${i}`,
    })),
  );
  const first = state.service.cleanupTurn();
  try {
    await started.promise;
    await Bun.sleep(0);
    expect(attempts.size).toBe(5);
  } finally {
    resume.resolve();
    await first;
  }
  expect(attempts.size).toBe(250);
  await state.service.cleanupTurn();
  expect(attempts.size).toBe(251);
});

test("cleanup drains multiple batches and inspects uncertain sessions only once per pass", async () => {
  const state = await fixture();
  await f.db.insert(meetingConnections).values(
    Array.from({ length: 120 }, (_, index) => ({
      organizationId: f.orgA,
      endpointId: state.a.participantId,
      direction: "send" as const,
      retiredAt: new Date(),
      cleanupAt: new Date(0),
      providerSessionId: `retired-${index}`,
      operationId: index === 0 ? crypto.randomUUID() : null,
      operationUntil: index === 0 ? new Date(Date.now() + 60_000) : null,
    })),
  );
  await state.service.cleanup();
  const retired = (await f.db.select().from(meetingConnections)).filter(
    (connection) => connection.retiredAt,
  );
  expect(retired).toHaveLength(120);
  expect(retired.filter((connection) => connection.providerSessionId)).toHaveLength(1);
  expect(state.inspections.get("retired-0")).toBe(1);
  expect(state.inspections.size).toBe(120);
});

test("ending a large call drains scoped cleanup even when retries are scheduled in the future", async () => {
  const state = await fixture();
  await f.db.insert(meetingConnections).values(
    Array.from({ length: 120 }, (_, index) => ({
      organizationId: f.orgA,
      endpointId: state.b.participantId,
      direction: "send" as const,
      retiredAt: new Date(),
      cleanupAt: new Date(Date.now() + 60_000),
      providerSessionId: `retired-${index}`,
    })),
  );
  value(await state.service.end(state.alice, state.a));
  const connections = await f.db.select().from(meetingConnections);
  expect(connections).toHaveLength(122);
  expect(connections.every((connection) => !connection.providerSessionId)).toBe(true);
});

test("leave still succeeds during a provider outage and retains durable cleanup work", async () => {
  const state = await fixture();
  value(await state.publish());
  state.failClosure(true);
  value(await state.service.leave(state.alice, state.a));
  const [pending] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(pending?.retiredAt).toBeInstanceOf(Date);
  expect(pending?.providerSessionId).toBeTruthy();
  state.failClosure(false);
  await f.db.update(meetingConnections).set({ cleanupAt: new Date(0) });
  await state.service.cleanup();
  const [finished] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(finished).toMatchObject({ providerSessionId: null });
});

for (const rejoin of [false, true]) {
  test(`${rejoin ? "rejoin" : "join after leaving"} does not retry another participant's failed media cleanup`, async () => {
    const state = await fixture();
    value(await state.publish());
    value(await state.service.session(state.alice, { ...state.a, direction: "send" }, true));
    state.failClosure(true);
    if (!rejoin) await state.bob.repositories.meetings.leave(state.b);
    const inspectionsBefore = state.inspections.get("session-1") ?? 0;
    const requestsBefore = state.mediaRequests.length;
    const joined = value(await state.service.join(state.bob, state.b));
    expect(joined.snapshot.call?.participants.some((p) => p.id === joined.participantId)).toBe(
      true,
    );
    expect(state.inspections.get("session-1") ?? 0).toBe(inspectionsBefore);
    expect(state.mediaRequests).toHaveLength(requestsBefore);
    const [pending] = await f.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, state.sender.connectionId));
    expect(pending).toMatchObject({ providerSessionId: "session-1" });
    state.failClosure(false);
    await f.db.update(meetingConnections).set({ cleanupAt: new Date(0) });
    await state.service.cleanup();
    const [finished] = await f.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.id, state.sender.connectionId));
    expect(finished).toMatchObject({ providerSessionId: null });
  });
}
