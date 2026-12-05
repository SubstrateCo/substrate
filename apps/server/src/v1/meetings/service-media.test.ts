import { measureDatabaseWork } from "../../../../../packages/database/src/measurement";
import { meetingConnections } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { meetingFixture, offer, value } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("demand lost during provider allocation cannot publish, and recovery keeps the human admitted", async () => {
  const state = await fixture();
  state.beforeAllocation(async () => {
    value(await state.service.heartbeat(state.bob, { ...state.ready, demands: [] }));
  });
  expect((await state.publish()).success).toBe(false);
  const fresh = value(await state.service.session(state.alice, { ...state.a, direction: "send" }));
  expect(fresh.connectionId).not.toBe(state.sender.connectionId);
  expect(
    value(await state.service.snapshot(state.alice, state.a)).call?.participants.map((p) => p.id),
  ).toContain(state.a.participantId);
});

test("close reports pending on provider failure and permits republication only after confirmed closure", async () => {
  const state = await fixture();
  const published = value(await state.publish());
  const close = { ...state.a, ...state.sender, trackIds: published.tracks.map((t) => t.id) };
  state.failClosure(true);
  expect(value(await state.service.close(state.alice, close))).toMatchObject({
    status: "pending",
    canReopen: false,
  });
  expect((await state.publish(state.sender.connectionId, "1")).success).toBe(false);
  state.failClosure(false);
  expect(value(await state.service.close(state.alice, close))).toMatchObject({
    status: "closed",
    canReopen: true,
  });
  expect((await state.publish(state.sender.connectionId, "1")).success).toBe(true);
});

test("concurrent direction setup and another participant heartbeat do not retire healthy sessions", async () => {
  const state = await fixture();
  const results = await Promise.all([
    state.service.session(state.bob, { ...state.b, direction: "send" }),
    state.service.session(state.bob, { ...state.b, direction: "receive" }),
    state.service.heartbeat(state.alice, {
      ...state.a,
      receiveAudio: false,
      receiveVideo: false,
      receiveScreen: false,
      demands: [],
    }),
  ]);
  expect(results.map((result) => result.success)).toEqual([true, true, true]);
  const connections = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.endpointId, state.b.participantId));
  expect(connections).toHaveLength(2);
  expect(
    connections.map((connection) => ({
      direction: connection.direction,
      retiredAt: connection.retiredAt,
      ready: !!connection.providerSessionId,
    })),
  ).toEqual(
    expect.arrayContaining([
      { direction: "send", retiredAt: null, ready: true },
      { direction: "receive", retiredAt: null, ready: true },
    ]),
  );
  expect(state.sessions.size).toBe(4);
});

test("screen stop and immediate re-share expose the new publication while keeping microphone media", async () => {
  const state = await fixture();
  const audio = value(await state.publish());
  value(
    await state.service.heartbeat(state.bob, {
      ...state.ready,
      receiveScreen: true,
      demands: [...state.ready.demands, { participantId: state.a.participantId, kind: "screen" }],
    }),
  );
  const screen = (mid: string, oldMid?: string) =>
    state.service.publish(state.alice, {
      ...state.a,
      connectionId: state.sender.connectionId,
      sessionDescription: {
        type: "offer",
        sdp: `${offer().sdp}${oldMid ? `m=video 9 RTP/AVP 96\r\na=mid:${oldMid}\r\na=inactive\r\n` : ""}m=video 9 RTP/AVP 96\r\na=mid:${mid}\r\na=sendonly\r\n`,
      },
      tracks: [{ mid, kind: "screen" }],
    });
  const first = value(await screen("1"));
  expect(
    value(
      await state.service.close(state.alice, {
        ...state.a,
        ...state.sender,
        trackIds: first.tracks.map((track) => track.id),
      }),
    ).status,
  ).toBe("closed");
  const second = value(await screen("2", "1"));
  const snapshot = value(await state.service.snapshot(state.bob, state.b));
  expect(snapshot.call?.tracks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: audio.tracks[0]!.id, kind: "audio" }),
      expect.objectContaining({ id: second.tracks[0]!.id, kind: "screen" }),
    ]),
  );
  expect(snapshot.call?.tracks.some((track) => track.id === first.tracks[0]!.id)).toBe(false);
});

test("configured media operations avoid redundant access checks and snapshots", async () => {
  const state = await fixture();
  value(
    await state.service.heartbeat(state.bob, {
      ...state.ready,
      receiveVideo: true,
      demands: [
        { participantId: state.a.participantId, kind: "audio" },
        { participantId: state.a.participantId, kind: "video" },
      ],
    }),
  );
  const published = await measureDatabaseWork(() =>
    state.service.publish(state.alice, {
      ...state.a,
      connectionId: state.sender.connectionId,
      sessionDescription: {
        type: "offer",
        sdp: `${offer().sdp}m=video 9 RTP/AVP 96\r\na=mid:1\r\na=sendonly\r\n`,
      },
      tracks: [
        { mid: "0", kind: "audio" },
        { mid: "1", kind: "video" },
      ],
    }),
  );
  const pubData = value(published.result);
  expect(pubData.tracks).toHaveLength(2);
  expect(published.statements).toBeLessThanOrEqual(33);

  const bobSession = await measureDatabaseWork(() =>
    state.service.session(state.bob, { ...state.b, direction: "receive" }),
  );
  const bobReceiver = value(bobSession.result);
  expect(bobSession.statements).toBeLessThanOrEqual(33);

  const subscribed = await measureDatabaseWork(() =>
    state.service.subscribe(state.bob, {
      ...state.b,
      connectionId: bobReceiver.connectionId,
      trackIds: pubData.tracks.map((track) => track.id),
    }),
  );
  const subData = value(subscribed.result);
  expect(subData.tracks).toHaveLength(2);
  expect(subscribed.statements).toBeLessThanOrEqual(33);

  const videoSubId = subData.tracks.find((track) => track.kind === "video")!.id;
  const quality = await measureDatabaseWork(() =>
    state.service.quality(state.bob, {
      ...state.b,
      connectionId: bobReceiver.connectionId,
      tracks: [{ trackId: videoSubId, quality: "low" }],
    }),
  );
  value(quality.result);
  expect(quality.statements).toBeLessThanOrEqual(19);

  const ice = await measureDatabaseWork(() => state.service.ice(state.bob, state.b));
  value(ice.result);
  expect(ice.statements).toBeLessThanOrEqual(26);

  const closed = await measureDatabaseWork(() =>
    state.service.close(state.alice, {
      ...state.a,
      ...state.sender,
      trackIds: [pubData.tracks[0]!.id],
    }),
  );
  expect(value(closed.result).status).toBe("closed");
  expect(closed.statements).toBeLessThanOrEqual(41);

  const discarded = await measureDatabaseWork(() =>
    state.service.discard(state.alice, { ...state.a, ...state.sender }),
  );
  expect(value(discarded.result).status).toBe("closed");
  expect(discarded.statements).toBeLessThanOrEqual(47);
});
