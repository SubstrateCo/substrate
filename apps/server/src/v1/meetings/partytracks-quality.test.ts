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
  // A frozen clock never reaches the wait deadline: the update must go out on the poll after
  // the answer, not when its wait budget runs out.
  setSystemTime(new Date());
  try {
    // The third busy read follows a poll interval: the update is waiting for the answer.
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
    // The third busy read follows a poll interval: the update is waiting for the allocation.
    const waiting = Promise.withResolvers<void>();
    updated = watchedUpdate((reads) => {
      if (reads === 3) waiting.resolve();
    });
    await waiting.promise;
    during = operations();
  });
  // A frozen clock never reaches the wait deadline: the update must go out on the poll after
  // the allocation ends, not when its wait budget runs out.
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
  // partytracks-service.ts waits busyWaitMs = 5_000 for the answer and polls every
  // busyPollMs = 200. The frozen clock moves only here, so the deadline is start + 5_000.
  const start = Date.now();
  let settled = false;
  let pendingBeforeDeadline = false;
  let busyReads = 0;
  try {
    setSystemTime(new Date(start));
    const updated = watchedUpdate((reads) => {
      busyReads = reads;
      // Read 1 resolves the session before the deadline is set. Read 2 is the first poll.
      if (reads === 2) setSystemTime(new Date(start + 4_999));
      if (reads === 3) {
        // 1 ms before the deadline the update polled again instead of giving up.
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
  // At the deadline it gives up: the failed reservation reads the busy session once more.
  expect(busyReads).toBe(4);
  expect(operations()).not.toContain("tracks/update");
  expect((await receiverState()).connection).toMatchObject({ retiredAt: null, needsAnswer: true });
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
