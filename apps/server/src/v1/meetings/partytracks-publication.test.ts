import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { meetingFixture, offer, value } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("PartyTracks preserves native metadata and rejects borrowed sessions", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const context = s.a;
  const session = value(await sdk.session(s.alice, context));
  const input = {
    tracks: [{ location: "local" as const, trackName: crypto.randomUUID(), mid: "0" }],
    sessionDescription: offer(),
  };
  const denied = await sdk.tracks(s.bob, context, session.sessionId, input, { "0": "audio" });
  expect(denied).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  const published = value(
    await sdk.tracks(s.alice, context, session.sessionId, input, { "0": "audio" }),
  );
  const snapshot = value(await s.service.snapshot(s.bob, s.b));
  expect(published.tracks?.[0]!.trackName).toBe(input.tracks[0]!.trackName);
  expect(snapshot.call!.tracks[0]!.media).toEqual({
    sessionId: session.sessionId,
    trackName: input.tracks[0]!.trackName,
    location: "remote",
  });
  expect(s.mediaRequests.at(-1)!.body).toEqual(input);
});

test("an announcing client's publication is listed and pullable only once its publisher reports it sending", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const sender = value(await sdk.session(s.alice, s.a));
  const published = value(
    await sdk.tracks(
      s.alice,
      s.a,
      sender.sessionId,
      {
        tracks: [{ location: "local", trackName: "native-mic", mid: "0" }],
        sessionDescription: offer(),
      },
      { "0": "audio" },
      true,
    ),
  );
  expect(published.sessionDescription?.type).toBe("answer");
  const remote = {
    location: "remote" as const,
    sessionId: sender.sessionId,
    trackName: "native-mic",
  };
  const receiver = value(await sdk.session(s.bob, s.b));
  const pull = () => sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote] }, {});
  const hidden = value(await s.service.snapshot(s.bob, s.b));
  expect(hidden.call!.tracks).toEqual([]);
  // The SDK retries a pull whose track a successful response omits.
  expect(value(await pull())).toEqual({ tracks: [] });

  const quiet = { receiveAudio: false, receiveVideo: false, receiveScreen: false, demands: [] };
  value(await s.service.heartbeat(s.bob, { ...s.ready, sending: ["native-mic"] }));
  expect(value(await s.service.snapshot(s.bob, s.b)).call!.tracks).toEqual([]);
  value(await s.service.heartbeat(s.alice, { ...s.a, ...quiet, sending: ["native-mic"] }));
  const listed = value(await s.service.snapshot(s.bob, s.b));
  expect(listed.call!.tracks).toEqual([expect.objectContaining({ media: remote })]);
  expect(listed.call!.revision!).toBeGreaterThan(hidden.call!.revision!);
  expect(value(await pull()).tracks).toEqual([
    expect.objectContaining({ sessionId: sender.sessionId, trackName: "native-mic", mid: "0" }),
  ]);
});

test("an SDK publication already requested by the renderer can finish after demand is withdrawn", async () => {
  const s = await fixture();
  value(await s.service.heartbeat(s.bob, { ...s.ready, receiveAudio: false, demands: [] }));
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  const result = await sdk.tracks(
    s.alice,
    s.a,
    session.sessionId,
    {
      tracks: [{ location: "local", trackName: crypto.randomUUID(), mid: "0" }],
      sessionDescription: { type: "offer", sdp: offer().sdp + "a=msid:- captured-mic\r\n" },
    },
    { "0": "audio" },
  );
  expect(result).toMatchObject({ success: true });
  expect(s.sessions.get(session.sessionId)).toHaveLength(1);
});

test("PartyTracks rejects unlabelled MIDs and extra sending sections before provider publication", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  const input = {
    tracks: [{ location: "local" as const, trackName: "native-mic", mid: "0" }],
    sessionDescription: offer(),
  };
  expect(await sdk.tracks(s.alice, s.a, session.sessionId, input, {})).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(
    await sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        ...input,
        sessionDescription: {
          type: "offer",
          sdp: offer().sdp + "m=video 9 RTP/AVP 96\r\na=mid:1\r\na=sendonly\r\n",
        },
      },
      { "0": "audio" },
    ),
  ).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(s.sessions.get(session.sessionId)).toEqual([]);
});

test("PartyTracks receiving authorizes the exact native session and track pair", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const sender = value(await sdk.session(s.alice, s.a));
  const trackName = "native-microphone";
  value(
    await sdk.tracks(
      s.alice,
      s.a,
      sender.sessionId,
      {
        tracks: [{ location: "local", mid: "0", trackName }],
        sessionDescription: { type: "offer", sdp: offer().sdp + "a=msid:- captured-mic\r\n" },
      },
      { "0": "audio" },
    ),
  );
  const receiver = value(await sdk.session(s.bob, s.b));
  const result = value(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      {
        tracks: [{ location: "remote", trackName, sessionId: sender.sessionId }],
      },
      {},
    ),
  );
  expect(result.tracks?.[0]).toMatchObject({
    trackName,
    sessionId: sender.sessionId,
    mid: "0",
  });
  const requests = s.mediaRequests.length;
  // A pair that names no receivable publication never reaches the provider.
  expect(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      {
        tracks: [{ location: "remote", trackName, sessionId: receiver.sessionId }],
      },
      {},
    ),
  ).toEqual({ success: true, data: { tracks: [] } });
  expect(s.mediaRequests).toHaveLength(requests);
});

test("PartyTracks rejects more than three published tracks with an accurate message", async () => {
  const s = await fixture();
  const sdk = s.service.partytracks;
  const session = value(await sdk.session(s.alice, s.a));
  const mids = ["0", "1", "2", "3"];
  expect(
    await sdk.tracks(
      s.alice,
      s.a,
      session.sessionId,
      {
        tracks: mids.map((mid) => ({ location: "local", trackName: `native-${mid}`, mid })),
        sessionDescription: offer(),
      },
      Object.fromEntries(mids.map((mid) => [mid, "audio" as const])),
    ),
  ).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT", message: "A publication accepts at most three tracks." },
  });
});
