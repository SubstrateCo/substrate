import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { meetingFixture, publishNative, subscribedCamera, value } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();
const fixture = (options?: Parameters<typeof meetingFixture>[1]) => meetingFixture(f, options);

test("PartyTracks pulls fall back to an available simulcast layer unless the SDK chose otherwise", async () => {
  const s = await fixture();
  const { sdk, receiver, key, remote } = await publishNative(s, ["video"]);
  const pulled = value(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      { tracks: [{ ...remote("video"), simulcast: { preferredRid: "h" } }] },
      {},
    ),
  );
  const fallback = { priorityOrdering: "asciibetical", ridNotAvailable: "asciibetical" };
  expect(s.mediaRequests.at(-1)!.body).toEqual({
    tracks: [{ ...remote("video"), simulcast: { preferredRid: "h", ...fallback } }],
  });
  expect(pulled.tracks).toEqual([expect.objectContaining({ ...key("video"), mid: "0" })]);
  value(
    await sdk.quality(s.bob, s.b, receiver.sessionId, {
      tracks: [{ ...remote("video"), mid: "0", simulcast: { preferredRid: "l" } }],
    }),
  );
  expect(s.mediaRequests.at(-1)!.body).toEqual({
    tracks: [{ ...remote("video"), mid: "0", simulcast: { preferredRid: "l", ...fallback } }],
  });
  const chosen = {
    preferredRid: "h",
    priorityOrdering: "none" as const,
    ridNotAvailable: "none" as const,
  };
  value(
    await sdk.quality(s.bob, s.b, receiver.sessionId, {
      tracks: [{ ...remote("video"), mid: "0", simulcast: chosen }],
    }),
  );
  expect(s.mediaRequests.at(-1)!.body).toEqual({
    tracks: [{ ...remote("video"), mid: "0", simulcast: chosen }],
  });
});

test("quality updates reject conflicting publications for one MID before contacting the provider", async () => {
  const s = await fixture();
  const { sdk, receiver, remote } = await subscribedCamera(s);
  const before = s.mediaRequests.length;
  const result = await sdk.quality(s.bob, s.b, receiver.sessionId, {
    tracks: [
      { ...remote("video"), mid: "0", simulcast: { preferredRid: "l" } },
      { ...remote("audio"), mid: "0", simulcast: { preferredRid: "h" } },
    ],
  });
  expect(result.success).toBe(false);
  expect(s.mediaRequests).toHaveLength(before);
});

test("a stale publication in an SDK pull batch does not fail the other pulls", async () => {
  const s = await fixture();
  const { sdk, receiver, key, remote, receiverState } = await publishNative(s);
  const result = value(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      { tracks: [remote("audio"), remote("ended")] },
      {},
    ),
  );
  expect(result.tracks).toEqual([expect.objectContaining({ ...key("audio"), mid: "0" })]);
  expect(s.mediaRequests.at(-1)!.body).toEqual({ tracks: [remote("audio")] });
  expect(await receiverState()).toMatchObject({
    connection: { retiredAt: null, operationId: null, needsAnswer: false },
    tracks: [{ kind: "audio", state: "active" }],
  });
});

test("an SDK pull batch whose publications all ended lets the SDK retry each pull", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, receiverState } = await publishNative(s);
  const requests = s.mediaRequests.length;
  for (const tracks of [[remote("ended")], [remote("ended"), remote("gone")]])
    expect(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks }, {})).toEqual({
      success: true,
      data: { tracks: [] },
    });
  expect(s.mediaRequests).toHaveLength(requests);
  expect(await receiverState()).toEqual({
    connection: expect.objectContaining({ retiredAt: null, operationId: null, needsAnswer: false }),
    tracks: [],
  });
});

test("an SDK pull with no publication still fails for a caller who is not a participant", async () => {
  const s = await fixture();
  const { sdk, receiver, remote } = await publishNative(s);
  const requests = s.mediaRequests.length;
  const input = { tracks: [remote("ended")] };
  expect(await sdk.tracks(s.alice, s.b, receiver.sessionId, input, {})).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  const meetings = s.bob.repositories.meetings;
  let revoked = false;
  const revoking = {
    ...s.bob,
    repositories: {
      ...s.bob.repositories,
      meetings: {
        ...meetings,
        resolvePublications: async (...args: Parameters<typeof meetings.resolvePublications>) => {
          if (!revoked) await f.messaging("alice").removeMember(s.a.conversationId, f.bob);
          revoked = true;
          return meetings.resolvePublications(...args);
        },
      },
    },
  };
  expect(await sdk.tracks(revoking, s.b, receiver.sessionId, input, {})).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  expect(s.mediaRequests).toHaveLength(requests);
});

test("a provider failure for one SDK pull keeps the batch's other pulls and the connection", async () => {
  const s = await fixture();
  const { sdk, receiver, key, remote, receiverState } = await publishNative(s, ["audio", "video"]);
  s.failPulls(["native-video"]);
  const result = value(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      { tracks: [remote("audio"), remote("video")] },
      {},
    ),
  );
  expect(result.tracks?.find((track) => track.trackName === "native-audio")?.mid).toBe("0");
  expect(result.tracks?.find((track) => track.trackName === "native-video")?.mid).toBeUndefined();
  const state = await receiverState();
  expect(state.connection).toMatchObject({
    retiredAt: null,
    operationId: null,
    needsAnswer: false,
  });
  expect(state.tracks.toSorted((a, b) => a.kind.localeCompare(b.kind))).toEqual([
    { kind: "audio", state: "active" },
    { kind: "video", state: "closed" },
  ]);

  s.failPulls([]);
  const retried = value(
    await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("video")] }, {}),
  );
  expect(retried.tracks?.[0]).toMatchObject({ ...key("video"), mid: "1" });
});

test("a pull the SFU refuses before the transport connects keeps the connection for its retry", async () => {
  const s = await fixture();
  const { sdk, receiver, key, remote, receiverState } = await publishNative(s);
  s.interceptNext("/tracks/new", async () =>
    Response.json({ errorCode: "session_error" }, { status: 425 }),
  );
  const pull = () => sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {});
  expect(await pull()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(await receiverState()).toMatchObject({
    connection: { retiredAt: null, operationId: null, needsAnswer: false },
    tracks: [{ kind: "audio", state: "closed" }],
  });
  expect(value(await pull()).tracks).toEqual([
    expect.objectContaining({ ...key("audio"), mid: "0" }),
  ]);
});

test("a pull whose publication closes during negotiation completes the others and keeps the connection", async () => {
  const s = await fixture();
  const { sdk, sender, receiver, key, remote, receiverState } = await publishNative(s, [
    "audio",
    "video",
  ]);
  s.failPulls([], true);
  s.beforeAllocation(async () => {
    s.beforeAllocation(async () => {});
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
  });
  const pulled = value(
    await sdk.tracks(
      s.bob,
      s.b,
      receiver.sessionId,
      { tracks: [remote("audio"), remote("video")] },
      {},
    ),
  );
  expect(pulled.sessionDescription?.type).toBe("offer");
  expect(pulled.tracks).toEqual([expect.objectContaining({ ...key("audio"), mid: "0" })]);
  const state = await receiverState();
  expect(state.connection).toMatchObject({ retiredAt: null, operationId: null, needsAnswer: true });
  expect(state.tracks.toSorted((a, b) => a.kind.localeCompare(b.kind))).toEqual([
    { kind: "audio", state: "active" },
    { kind: "video", state: "closing" },
  ]);

  value(
    await sdk.answer(s.bob, s.b, receiver.sessionId, {
      sessionDescription: { type: "answer", sdp: "v=0\r\n" },
    }),
  );
  await s.service.cleanup();
  expect(s.sessions.get(receiver.sessionId)?.find((track) => track.mid === "1")?.status).toBe(
    "inactive",
  );
  expect((await receiverState()).tracks).toContainEqual({ kind: "video", state: "closed" });
});

test("an SDK pull batch that fails entirely leaves negotiation matching the provider", async () => {
  const s = await fixture();
  const { sdk, receiver, key, remote, receiverState } = await publishNative(s);
  s.failPulls(["native-audio"]);
  // The SDK retries a pull only when a successful response omits its track.
  expect(
    value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {})),
  ).toEqual({ tracks: [] });
  expect(await receiverState()).toMatchObject({
    connection: { retiredAt: null, operationId: null, needsAnswer: false },
    tracks: [{ kind: "audio", state: "closed" }],
  });

  // A provider offer must still be answered, even when no pull succeeded.
  s.failPulls(["native-audio"], true);
  const offered = value(
    await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}),
  );
  expect(offered.sessionDescription?.type).toBe("offer");
  expect((await receiverState()).connection).toMatchObject({ retiredAt: null, needsAnswer: true });
  value(
    await sdk.answer(s.bob, s.b, receiver.sessionId, {
      sessionDescription: { type: "answer", sdp: "v=0\r\n" },
    }),
  );
  expect((await receiverState()).connection).toMatchObject({ needsAnswer: false });

  s.failPulls([]);
  const retried = value(
    await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}),
  );
  expect(retried.tracks).toEqual([expect.objectContaining({ ...key("audio"), mid: "0" })]);
});
