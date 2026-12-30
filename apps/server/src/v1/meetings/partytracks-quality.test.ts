import { ConflictError } from "@substrate/database";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { meetingFixture, subscribedCamera, value } from "./test-support";
import { expect, setSystemTime, test } from "bun:test";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("an SDK layer update during a pending negotiation is applied after the answer", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, watchedUpdate, operations } = await subscribedCamera(s);
  s.failPulls([], true);
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
  setSystemTime(new Date());
  try {
    const waiting = Promise.withResolvers<void>();
    const updated = watchedUpdate((reads) => {
      if (reads === 3) waiting.resolve();
    });
    await waiting.promise;
    expect(operations()).not.toContain("tracks/update");
    value(
      await sdk.answer(s.bob, s.b, receiver.sessionId, {
        sessionDescription: { type: "answer", sdp: "v=0\r\n" },
      }),
    );
    value(await updated);
  } finally {
    setSystemTime();
  }
  expect(operations().slice(-2)).toEqual(["renegotiate", "tracks/update"]);
});

test("an SDK layer update never reaches the provider while another operation is in flight", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, watchedUpdate, operations } = await subscribedCamera(s);
  let updated: ReturnType<typeof watchedUpdate> | undefined;
  let during: string[] = [];
  s.beforeAllocation(async () => {
    const waiting = Promise.withResolvers<void>();
    updated = watchedUpdate((reads) => {
      if (reads === 3) waiting.resolve();
    });
    await waiting.promise;
    during = operations();
  });
  setSystemTime(new Date());
  try {
    value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
    s.beforeAllocation(async () => {});
    expect(during).not.toContain("tracks/update");
    value(await updated!);
  } finally {
    setSystemTime();
  }
  expect(operations().slice(-2)).toEqual(["tracks/new", "tracks/update"]);
});

test("an SDK layer update gives up after a bounded wait for an unanswered offer", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, watchedUpdate, operations, receiverState } =
    await subscribedCamera(s);
  s.failPulls([], true);
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
  const start = Date.now();
  let settled = false;
  let pendingBeforeDeadline = false;
  let busyReads = 0;
  try {
    setSystemTime(new Date(start));
    const updated = watchedUpdate((reads) => {
      busyReads = reads;
      if (reads === 2) setSystemTime(new Date(start + 4_999));
      if (reads === 3) {
        pendingBeforeDeadline = !settled;
        setSystemTime(new Date(start + 5_000));
      }
    });
    void updated.then(() => {
      settled = true;
    });
    expect(await updated).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  } finally {
    setSystemTime();
  }
  expect(pendingBeforeDeadline).toBe(true);
  expect(busyReads).toBe(3);
  expect(operations()).not.toContain("tracks/update");
  expect((await receiverState()).connection).toMatchObject({ retiredAt: null, needsAnswer: true });
});

test("a conflict at the quality deadline survives a subsequent session change", async () => {
  const s = await fixture();
  const { update, operations } = await subscribedCamera(s);
  const meetings = s.bob.repositories.meetings;
  const start = Date.now();
  let expired = false;
  const reserve: typeof meetings.reserve = async () => {
    expired = true;
    setSystemTime(new Date(start + 5_000));
    throw new ConflictError("Reservation failed.");
  };
  const resolveSession: typeof meetings.resolveSession = async (...args) => {
    if (expired) throw new ConflictError("Session changed.");
    return meetings.resolveSession(...args);
  };
  try {
    setSystemTime(new Date(start));
    expect(
      await update({
        ...s.bob,
        repositories: { ...s.bob.repositories, meetings: { ...meetings, reserve, resolveSession } },
      }),
    ).toMatchObject({
      success: false,
      error: { code: "CONFLICT", message: "Reservation failed." },
    });
  } finally {
    setSystemTime();
  }
  expect(operations()).not.toContain("tracks/update");
});

test("a provider rejection of an SDK layer update leaves the connection usable", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, update, receiverState } = await subscribedCamera(s);
  s.failUpdate();
  expect(await update()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(await receiverState()).toMatchObject({
    connection: { retiredAt: null, operationId: null, needsAnswer: false },
    tracks: [{ kind: "video", state: "active" }],
  });
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
});

test("a layer update retries when another writer claims the connection after its free check", async () => {
  const s = await fixture();
  const { update, operations, receiverState } = await subscribedCamera(s);
  const meetings = s.bob.repositories.meetings;
  let operationId: string | undefined;
  let attempts = 0;
  const reserve: typeof meetings.reserve = async (...args) => {
    const reserved = await meetings.reserve(...args);
    if (args[1] === "quality" && ++attempts === 1) {
      operationId = reserved.result.operationId;
      throw new ConflictError("A competing writer claimed the connection.");
    }
    return reserved;
  };
  const resolveSession: typeof meetings.resolveSession = async (...args) => {
    const read = await meetings.resolveSession(...args);
    if (operationId && read.result.operationId === operationId) {
      await meetings.releaseOperation(read.result.id, operationId);
      operationId = undefined;
    }
    return read;
  };
  value(
    await update({
      ...s.bob,
      repositories: { ...s.bob.repositories, meetings: { ...meetings, reserve, resolveSession } },
    }),
  );
  expect(attempts).toBe(2);
  expect(operations().filter((operation) => operation === "tracks/update")).toHaveLength(1);
  expect((await receiverState()).connection).toMatchObject({
    retiredAt: null,
    operationId: null,
    needsAnswer: false,
  });
});
