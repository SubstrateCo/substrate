import { meetingConnections, meetingTracks } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { meetingFixture, offer, publishNative, subscribedCamera, value } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("SDK replacement fences its old session without withdrawing receive demand", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const old = value(await sdk.session(s.bob, s.b));
  const replacement = value(await sdk.session(s.bob, s.b));
  expect(replacement.sessionId).not.toBe(old.sessionId);
  const snapshot = value(await s.service.snapshot(s.alice, s.a));
  expect(
    snapshot.call!.participants.find((participant) => participant.id === s.a.participantId)!
      .publishKinds,
  ).toContain("audio");
  expect(
    await sdk.answer(s.bob, s.b, old.sessionId, {
      sessionDescription: { type: "answer", sdp: "v=0\r\n" },
    }),
  ).toMatchObject({ success: false, error: { code: "CONFLICT" } });
});

test("a brief demand withdrawal does not force-close an SDK-owned publication", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  const metadata = {
    sessionId: session.sessionId,
    trackName: "native-microphone",
    location: "remote" as const,
  };
  value(
    await sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        tracks: [{ location: "local", trackName: metadata.trackName, mid: "0" }],
        sessionDescription: offer(),
      },
      { "0": "audio" },
    ),
  );

  const withdrawn = value(
    await s.service.heartbeat(s.bob, {
      ...s.ready,
      receiveAudio: false,
      demands: [],
    }),
  );
  expect(
    withdrawn.call!.participants.find((participant) => participant.id === s.a.participantId)!
      .publishKinds,
  ).not.toContain("audio");
  expect(
    withdrawn.call!.tracks.find((track) => track.participantId === s.a.participantId)?.media,
  ).toEqual(metadata);
  const receiver = value(await sdk.session(s.bob, s.b));
  expect(
    await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [metadata] }, {}),
  ).toMatchObject({ success: true });

  const restored = value(await s.service.heartbeat(s.bob, s.ready));
  expect(
    restored.call!.tracks.find((track) => track.participantId === s.a.participantId)?.media,
  ).toEqual(metadata);
  expect(s.mediaRequests.filter((request) => request.path.endsWith("/tracks/close"))).toEqual([]);
});

test("an SDK subscription completes its negotiation when demand changes during allocation", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const sender = value(await sdk.session(s.alice, s.a));
  value(
    await sdk.tracks(
      s.alice,
      s.a,
      sender.sessionId,
      {
        tracks: [{ location: "local", trackName: "native-microphone", mid: "0" }],
        sessionDescription: offer(),
      },
      { "0": "audio" },
    ),
  );
  const receiver = value(await sdk.session(s.bob, s.b));
  s.beforeAllocation(async () => {
    value(await s.service.heartbeat(s.bob, { ...s.ready, receiveAudio: false, demands: [] }));
  });
  expect(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      {
        tracks: [
          { location: "remote", sessionId: sender.sessionId, trackName: "native-microphone" },
        ],
      },
      {},
    ),
  ).toMatchObject({ success: true });
  s.beforeAllocation(async () => {});
  expect(
    await sdk.close(s.bob, s.b, receiver.sessionId, {
      tracks: [{ mid: "0" }],
      force: false,
      sessionDescription: {
        type: "offer",
        sdp: "v=0\r\nm=audio 0 RTP/AVP 111\r\na=mid:0\r\na=inactive\r\n",
      },
    }),
  ).toMatchObject({ success: true });
});

test("a push the SFU refuses for a transient reason keeps the connection for its retry", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  const push = () =>
    sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        tracks: [{ location: "local", trackName: "native-mic", mid: "0" }],
        sessionDescription: offer(),
      },
      { "0": "audio" },
    );
  s.interceptNext("/tracks/new", async () =>
    Response.json({ errorCode: "retryable_transient_error" }, { status: 503 }),
  );
  expect(await push()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(value(await push()).tracks).toEqual([
    expect.objectContaining({ trackName: "native-mic", mid: "0" }),
  ]);
  const media = { sessionId: session.sessionId, trackName: "native-mic", location: "remote" };
  expect(value(await s.service.snapshot(s.bob, s.b)).call!.tracks).toEqual([
    expect.objectContaining({ participantId: s.a.participantId, media }),
  ]);
  value(
    await sdk.close(s.alice, s.a, session.sessionId, {
      tracks: [{ mid: "0" }],
      force: false,
      sessionDescription: {
        type: "offer",
        sdp: "v=0\r\nm=audio 0 RTP/AVP 111\r\na=mid:0\r\na=inactive\r\n",
      },
    }),
  );
  expect(value(await s.service.snapshot(s.bob, s.b)).call!.tracks).toEqual([]);
});

test("an SFU request with an unknown outcome still retires the connection", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  s.interceptNext("/tracks/new", async () => {
    throw new DOMException("Timed out", "TimeoutError");
  });
  expect(
    await sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        tracks: [{ location: "local", trackName: "native-mic", mid: "0" }],
        sessionDescription: offer(),
      },
      { "0": "audio" },
    ),
  ).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(
    await s.db
      .select()
      .from(meetingConnections)
      .where(eq(meetingConnections.providerSessionId, session.sessionId)),
  ).toMatchObject([{ retiredAt: expect.any(Date) }]);
});

test("a receiver's close that races cleanup of the same mid succeeds and keeps the connection", async () => {
  const s = await fixture();
  const { sdk, sender, receiver, receiverState } = await subscribedCamera(s);
  value(
    await sdk.close(s.alice, s.a, sender.sessionId, {
      tracks: [{ mid: "1" }],
      force: false,
      sessionDescription: {
        type: "offer",
        sdp: "v=0\r\nm=audio 9 RTP/AVP 111\r\na=mid:0\r\na=sendonly\r\nm=video 0 RTP/AVP 96\r\na=mid:1\r\na=inactive\r\n",
      },
    }),
  );
  const inspecting = Promise.withResolvers<void>();
  const inspected = Promise.withResolvers<void>();
  s.interceptNext(receiver.sessionId, async () => {
    inspecting.resolve();
    await inspected.promise;
    return undefined;
  });
  const cleanup = s.service.cleanup();
  await inspecting.promise;
  const close = sdk.close(s.bob, s.b, receiver.sessionId, {
    tracks: [{ mid: "0" }],
    force: false,
    sessionDescription: {
      type: "offer",
      sdp: "v=0\r\nm=video 0 RTP/AVP 96\r\na=mid:0\r\na=inactive\r\n",
    },
  });
  await Bun.sleep(300);
  inspected.resolve();
  await cleanup;
  expect(value(await close).sessionDescription?.type).toBe("answer");
  expect(s.mediaRequests.at(-1)).toMatchObject({
    path: `${receiver.sessionId}/tracks/close`,
    body: { force: false },
  });
  expect(await receiverState()).toMatchObject({
    connection: { retiredAt: null, operationId: null, needsAnswer: false },
    tracks: [{ kind: "video", state: "closed" }],
  });
});

test("ending the meeting still rejects an SDK allocation already in flight", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  s.beforeAllocation(async () => {
    value(await s.service.end(s.alice, s.a));
  });
  expect(
    await sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        tracks: [{ location: "local", trackName: "native-microphone", mid: "0" }],
        sessionDescription: offer(),
      },
      { "0": "audio" },
    ),
  ).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(value(await s.service.snapshot(s.bob, s.b)).call).toBeNull();
});

test("negotiated SDK close withdraws publication and rejects another participant's mid", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  value(
    await sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        tracks: [{ location: "local", trackName: "native-mic", mid: "0" }],
        sessionDescription: { type: "offer", sdp: offer().sdp + "a=msid:- captured-mic\r\n" },
      },
      { "0": "audio" },
    ),
  );
  const input = {
    tracks: [{ mid: "0" }],
    force: false as const,
    sessionDescription: {
      type: "offer" as const,
      sdp: "v=0\r\nm=audio 0 RTP/AVP 111\r\na=mid:0\r\na=inactive\r\n",
    },
  };
  expect(await sdk.close(s.bob, s.a, session.sessionId, input)).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  const closed = value(await sdk.close(s.alice, s.a, session.sessionId, input));
  expect(closed.sessionDescription?.type).toBe("answer");
  expect(value(await s.service.snapshot(s.bob, s.b)).call!.tracks).toEqual([]);
  expect(s.mediaRequests.at(-1)!.body).toMatchObject({
    force: false,
    sessionDescription: input.sessionDescription,
  });
});

test("a rejected answer retires its connection even when the provider rejected it before mutation", async () => {
  const s = await fixture();
  const { sdk, sender, receiver, remote, receiverState } = await subscribedCamera(s);
  s.failPulls([], true);
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
  s.interceptNext("/renegotiate", async () =>
    Response.json({ errorCode: "retryable_transient_error" }, { status: 503 }),
  );
  const result = await sdk.answer(s.bob, s.b, receiver.sessionId, {
    sessionDescription: { type: "answer", sdp: "v=0\r\n" },
  });
  expect(result).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect((await receiverState()).connection?.retiredAt).toBeInstanceOf(Date);
  const [publisher] = await s.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.providerSessionId, sender.sessionId));
  expect(publisher).toMatchObject({ retiredAt: null });
  expect(value(await s.service.snapshot(s.bob, s.b)).call?.participants).toHaveLength(2);
});

test("a negotiated close returns its answer but retains unconfirmed tracks for cleanup", async () => {
  const s = await fixture();
  const { sdk, sender } = await publishNative(s, ["audio", "video"]);
  s.interceptNext("/tracks/close", async () =>
    Response.json({
      sessionDescription: { type: "answer", sdp: "partial-close-answer" },
      tracks: [{ mid: "0" }, { mid: "1", errorCode: "internal_error" }],
    }),
  );
  const result = value(
    await sdk.close(s.alice, s.a, sender.sessionId, {
      tracks: [{ mid: "0" }, { mid: "1" }],
      force: false,
      sessionDescription: {
        type: "offer",
        sdp: "v=0\r\nm=audio 0 RTP/AVP 111\r\na=mid:0\r\na=inactive\r\nm=video 0 RTP/AVP 96\r\na=mid:1\r\na=inactive\r\n",
      },
    }),
  );
  expect(result.sessionDescription).toEqual({ type: "answer", sdp: "partial-close-answer" });
  const [connection] = await s.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.providerSessionId, sender.sessionId));
  expect(connection).toMatchObject({ retiredAt: null, operationId: null, needsAnswer: false });
  const tracks = () =>
    s.db
      .select({ kind: meetingTracks.kind, state: meetingTracks.state })
      .from(meetingTracks)
      .where(eq(meetingTracks.connectionId, connection!.id))
      .orderBy(meetingTracks.kind);
  expect(await tracks()).toEqual([
    { kind: "audio", state: "closed" },
    { kind: "video", state: "closing" },
  ]);
  await s.db
    .update(meetingConnections)
    .set({ cleanupAt: new Date(0) })
    .where(eq(meetingConnections.id, connection!.id));
  await s.service.cleanup();
  expect(await tracks()).toEqual([
    { kind: "audio", state: "closed" },
    { kind: "video", state: "closed" },
  ]);
});

test("a rejected negotiated close keeps its tracks pending cleanup without retiring the connection", async () => {
  const s = await fixture();
  const { sdk, sender } = await publishNative(s);
  s.interceptNext("/tracks/close", async () =>
    Response.json({ errorCode: "retryable_transient_error" }, { status: 503 }),
  );
  const result = await sdk.close(s.alice, s.a, sender.sessionId, {
    tracks: [{ mid: "0" }],
    force: false,
    sessionDescription: {
      type: "offer",
      sdp: "v=0\r\nm=audio 0 RTP/AVP 111\r\na=mid:0\r\na=inactive\r\n",
    },
  });
  expect(result).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  const [connection] = await s.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.providerSessionId, sender.sessionId));
  expect(connection).toMatchObject({ retiredAt: null, operationId: null });
  expect(
    await s.db
      .select({ state: meetingTracks.state })
      .from(meetingTracks)
      .where(eq(meetingTracks.connectionId, connection!.id)),
  ).toEqual([{ state: "closing" }]);
});
