import { meetingConnections, meetingTracks } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { createMeetingIce } from "./ice/turn";
import { createMeetingService } from "./service";
import { createDisabledMeetingSfu } from "./sfu/sfu";
import { meetingFixture, offer, value } from "./test-support";
import { expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("join and ICE refresh share a per-user rolling issuance limit before participant admission", async () => {
  let now = 0;
  const ice = mock(async () => ({ iceServers: [{ urls: ["turn:relay.test"] }] }));
  const state = await fixture({ ice: { issue: ice }, now: () => now });
  expect(ice).toHaveBeenCalledTimes(2);
  const deniedTarget = { ...state.a, conversationId: crypto.randomUUID() };
  expect(await state.service.ice(state.alice, deniedTarget)).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  expect(await state.service.join(state.alice, deniedTarget)).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  expect(ice).toHaveBeenCalledTimes(2);
  for (let index = 0; index < 9; index++) value(await state.service.ice(state.alice, state.a));
  const join = mock(state.alice.repositories.meetings.join);
  const scope = {
    ...state.alice,
    repositories: {
      ...state.alice.repositories,
      meetings: { ...state.alice.repositories.meetings, join },
    },
  };
  const limited = {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many meeting connection attempts. Try again in a few minutes.",
    },
  };
  expect(await state.service.ice(state.alice, state.a)).toMatchObject(limited);
  expect(await state.service.join(scope, state.a)).toMatchObject(limited);
  expect(join).not.toHaveBeenCalled();
  expect(ice).toHaveBeenCalledTimes(11);
  value(await state.service.ice(state.bob, state.b));
  expect(ice).toHaveBeenCalledTimes(12);
  now = 10 * 60_000;
  value(await state.service.ice(state.alice, state.a));
  expect(ice).toHaveBeenCalledTimes(13);
});

test("media access errors precede missing calls and unavailable SFU configuration", async () => {
  const issue = mock(async () => ({ iceServers: [] }));
  const state = await fixture({ ice: { issue } });
  await f.messaging("alice").removeMember(state.a.conversationId, f.bob);
  const unavailable = createMeetingService({
    db: f.db,
    publish: async (committed) => committed.result,
    ice: { ...createMeetingIce(), issue },
    sfu: createDisabledMeetingSfu(),
  });
  const input = {
    ...state.a,
    callId: crypto.randomUUID(),
    connectionId: state.sender.connectionId,
    direction: "send" as const,
  };
  const operations = [
    (service: typeof state.service, scope: typeof state.alice) => service.ice(scope, input),
    (service: typeof state.service, scope: typeof state.alice) => service.session(scope, input),
    (service: typeof state.service, scope: typeof state.alice) =>
      service.publish(scope, {
        ...input,
        sessionDescription: offer(),
        tracks: [{ kind: "audio", mid: "0" }],
      }),
    (service: typeof state.service, scope: typeof state.alice) =>
      service.subscribe(scope, { ...input, trackIds: [crypto.randomUUID()] }),
    (service: typeof state.service, scope: typeof state.alice) =>
      service.renegotiate(scope, {
        ...input,
        sessionDescription: { ...offer(), type: "answer" },
      }),
    (service: typeof state.service, scope: typeof state.alice) =>
      service.quality(scope, {
        ...input,
        tracks: [{ trackId: crypto.randomUUID(), quality: "low" }],
      }),
  ];
  for (const operation of operations) {
    for (const service of [state.service, unavailable])
      expect(await operation(service, state.bob)).toMatchObject({
        success: false,
        error: { code: "NOT_FOUND" },
      });
    expect(await operation(state.service, state.alice)).toMatchObject({
      success: false,
      error: { code: "CONFLICT", message: "This meeting has ended." },
    });
    expect(await operation(unavailable, state.alice)).toMatchObject({
      success: false,
      error: {
        code: "CONFLICT",
        message: "Meeting media is not configured on this server.",
      },
    });
  }
  expect(issue).toHaveBeenCalledTimes(2);
  expect(state.sessions.size).toBe(2);
  expect(state.mediaRequests).toHaveLength(0);
});

test("camera subscriptions select layers and quality failures do not retire the connection", async () => {
  const state = await fixture();
  const kinds = ["audio", "video", "screen"] as const;
  value(
    await state.service.heartbeat(state.bob, {
      ...state.ready,
      receiveVideo: true,
      receiveScreen: true,
      demands: kinds.map((kind) => ({ participantId: state.a.participantId, kind })),
    }),
  );
  const published = value(
    await state.service.publish(state.alice, {
      ...state.a,
      connectionId: state.sender.connectionId,
      sessionDescription: {
        type: "offer",
        sdp: [
          "v=0",
          ...kinds.flatMap((kind, index) => [
            `m=${kind === "audio" ? "audio" : "video"} 9 RTP/AVP ${kind === "audio" ? "111" : "96"}`,
            `a=mid:${index}`,
            "a=sendonly",
          ]),
          "",
        ].join("\r\n"),
      },
      tracks: kinds.map((kind, index) => ({ kind, mid: String(index) })),
    }),
  );
  const receiver = value(
    await state.service.session(state.bob, { ...state.b, direction: "receive" }),
  );
  const cameraId = published.tracks.find((track) => track.kind === "video")!.id;
  const subscribed = value(
    await state.service.subscribe(state.bob, {
      ...state.b,
      connectionId: receiver.connectionId,
      trackIds: published.tracks.map((track) => track.id),
      lowTrackIds: [cameraId],
    }),
  );
  const policy = { priorityOrdering: "none", ridNotAvailable: "asciibetical" };
  expect(
    state.mediaRequests.find((request) => request.path === "session-3/tracks/new")?.body,
  ).toEqual({
    tracks: [
      { location: "remote", sessionId: "session-1", trackName: published.tracks[0]!.id },
      {
        location: "remote",
        sessionId: "session-1",
        trackName: cameraId,
        simulcast: { ...policy, preferredRid: "l" },
      },
      { location: "remote", sessionId: "session-1", trackName: published.tracks[2]!.id },
    ],
  });
  const camera = subscribed.tracks.find((track) => track.kind === "video")!;
  const input = {
    ...state.b,
    connectionId: receiver.connectionId,
    tracks: [{ trackId: camera.id, quality: "high" as const }],
  };
  value(await state.service.quality(state.bob, input));
  expect(state.mediaRequests.at(-1)?.body).toEqual({
    tracks: [
      {
        location: "remote",
        mid: camera.mid,
        sessionId: "session-1",
        trackName: cameraId,
        simulcast: { ...policy, preferredRid: "h" },
      },
    ],
  });
  const requests = state.mediaRequests.length;
  for (const trackId of [
    cameraId,
    subscribed.tracks.find((track) => track.kind === "audio")!.id,
    subscribed.tracks.find((track) => track.kind === "screen")!.id,
  ])
    expect(
      (await state.service.quality(state.bob, { ...input, tracks: [{ trackId, quality: "low" }] }))
        .success,
    ).toBe(false);
  expect((await state.service.quality(state.alice, { ...input, ...state.a })).success).toBe(false);
  expect(state.mediaRequests).toHaveLength(requests);
  state.failUpdate();
  const failed = await state.service.quality(state.bob, input);
  expect(failed).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  const [connection] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, receiver.connectionId));
  expect(connection).toMatchObject({ retiredAt: null, operationId: null, needsAnswer: false });
  const [playing] = await f.db.select().from(meetingTracks).where(eq(meetingTracks.id, camera.id));
  expect(playing).toMatchObject({ state: "active" });
  await f.db.update(meetingTracks).set({ state: "closing" }).where(eq(meetingTracks.id, camera.id));
  expect((await state.service.quality(state.bob, input)).success).toBe(false);
});

test("camera subscriptions default to the high layer", async () => {
  const state = await fixture();
  value(
    await state.service.heartbeat(state.bob, {
      ...state.ready,
      receiveVideo: true,
      demands: [{ participantId: state.a.participantId, kind: "video" }],
    }),
  );
  const published = value(
    await state.service.publish(state.alice, {
      ...state.a,
      connectionId: state.sender.connectionId,
      sessionDescription: {
        type: "offer",
        sdp: "v=0\r\nm=video 9 RTP/AVP 96\r\na=mid:0\r\na=sendonly\r\n",
      },
      tracks: [{ kind: "video", mid: "0" }],
    }),
  );
  const receiver = value(
    await state.service.session(state.bob, { ...state.b, direction: "receive" }),
  );
  value(
    await state.service.subscribe(state.bob, {
      ...state.b,
      connectionId: receiver.connectionId,
      trackIds: [published.tracks[0]!.id],
    }),
  );
  expect(state.mediaRequests.at(-1)?.body).toMatchObject({
    tracks: [
      {
        simulcast: { preferredRid: "h", priorityOrdering: "none", ridNotAvailable: "asciibetical" },
      },
    ],
  });
});

test("provider failure fences only the failed direction and permits a fresh session on the same participant", async () => {
  const state = await fixture();
  state.failAllocation();
  expect((await state.publish()).success).toBe(false);
  const snapshot = value(await state.service.snapshot(state.alice, state.a));
  expect(snapshot.call?.participants.map((p) => p.id)).toEqual([
    state.a.participantId,
    state.b.participantId,
  ]);
  const fresh = value(await state.service.session(state.alice, { ...state.a, direction: "send" }));
  expect(fresh.connectionId).not.toBe(state.sender.connectionId);
  const receiver = value(
    await state.service.session(state.alice, { ...state.a, direction: "receive" }),
  );
  expect(receiver.connectionId).toBe(state.receiver.connectionId);
  const old = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(old[0]?.retiredAt).toBeInstanceOf(Date);
  expect(old[0]?.providerSessionId).toBeTruthy();
});

test("failed publication cleanup waits for the operation lease, then clears the session and operation", async () => {
  const state = await fixture();
  state.failAllocation();
  expect((await state.publish()).success).toBe(false);
  await state.service.cleanup();
  const [pending] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(pending?.providerSessionId).toBeTruthy();
  expect(pending?.operationId).toBeTruthy();
  await f.db
    .update(meetingConnections)
    .set({ operationUntil: new Date(0), cleanupAt: new Date(0) })
    .where(eq(meetingConnections.id, state.sender.connectionId));
  await state.service.cleanup();
  const [finished] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(finished).toMatchObject({ providerSessionId: null, operationId: null });
});
