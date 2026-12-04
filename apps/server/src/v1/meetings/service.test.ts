import type { ServiceResult } from "@substrate/contracts/result";

import { measureDatabaseWork } from "../../../../../packages/database/src/measurement";
import { meetingConnections, meetingTracks } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import type { MeetingIce } from "./ice/turn";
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
const offer = (mid = "0") => ({
  type: "offer" as const,
  sdp: `v=0\r\nm=audio 9 RTP/AVP 111\r\na=mid:${mid}\r\na=sendonly\r\n`,
});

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

async function publishNative(
  s: Awaited<ReturnType<typeof fixture>>,
  kinds: ("audio" | "video")[] = ["audio"],
) {
  const sdk = s.service.partytracks;
  const sender = value(await sdk.session(s.alice, s.a));
  value(
    await sdk.tracks(
      s.alice,
      s.a,
      sender.sessionId,
      {
        tracks: kinds.map((kind, index) => ({
          location: "local",
          trackName: `native-${kind}`,
          mid: String(index),
        })),
        sessionDescription: {
          type: "offer",
          sdp: [
            "v=0",
            ...kinds.flatMap((kind, index) => [
              `m=${kind} 9 RTP/AVP ${kind === "audio" ? "111" : "96"}`,
              `a=mid:${index}`,
              "a=sendonly",
            ]),
            "",
          ].join("\r\n"),
        },
      },
      Object.fromEntries(kinds.map((kind, index) => [String(index), kind])),
    ),
  );
  const receiver = value(await sdk.session(s.bob, s.b));
  const [connection] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.providerSessionId, receiver.sessionId));
  // The SDK matches pull results by these two fields.
  const key = (kind: string) => ({ trackName: `native-${kind}`, sessionId: sender.sessionId });
  const remote = (kind: string) => ({ location: "remote" as const, ...key(kind) });
  const receiverState = async () => ({
    connection: (
      await f.db.select().from(meetingConnections).where(eq(meetingConnections.id, connection!.id))
    )[0],
    tracks: (
      await f.db.select().from(meetingTracks).where(eq(meetingTracks.connectionId, connection!.id))
    ).map((track) => ({ kind: track.kind, state: track.state })),
  });
  return { sdk, sender, receiver, key, remote, receiverState };
}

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
  expect(s.mediaRequests.at(-1)!.body).toEqual({
    tracks: [
      { ...remote("video"), simulcast: { preferredRid: "h", ridNotAvailable: "asciibetical" } },
    ],
  });
  expect(pulled.tracks).toEqual([expect.objectContaining({ ...key("video"), mid: "0" })]);
  value(
    await sdk.quality(s.bob, s.b, receiver.sessionId, {
      tracks: [{ ...remote("video"), mid: "0", simulcast: { preferredRid: "l" } }],
    }),
  );
  expect(s.mediaRequests.at(-1)!.body).toEqual({
    tracks: [
      {
        ...remote("video"),
        mid: "0",
        simulcast: { preferredRid: "l", ridNotAvailable: "asciibetical" },
      },
    ],
  });
  const chosen = { preferredRid: "h", ridNotAvailable: "none" as const };
  value(
    await sdk.quality(s.bob, s.b, receiver.sessionId, {
      tracks: [{ ...remote("video"), mid: "0", simulcast: chosen }],
    }),
  );
  expect(s.mediaRequests.at(-1)!.body).toEqual({
    tracks: [{ ...remote("video"), mid: "0", simulcast: chosen }],
  });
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
  // A publication the receiver cannot resolve is never forwarded to the provider.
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
  // Access revoked after the session check: the empty answer must not hide the revocation.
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

async function subscribedCamera(s: Awaited<ReturnType<typeof fixture>>) {
  const native = await publishNative(s, ["audio", "video"]);
  const { sdk, receiver, remote } = native;
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("video")] }, {}));
  const update = () =>
    sdk.quality(s.bob, s.b, receiver.sessionId, {
      tracks: [{ ...remote("video"), mid: "0", simulcast: { preferredRid: "l" } }],
    });
  const operations = () =>
    s.mediaRequests.map((request) => request.path.split("/").slice(1).join("/"));
  return { ...native, update, operations };
}

test("an SDK layer update during a pending negotiation is applied after the answer", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, update, operations } = await subscribedCamera(s);
  s.failPulls([], true);
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
  const updated = update();
  await Bun.sleep(400);
  expect(operations()).not.toContain("tracks/update");
  value(
    await sdk.answer(s.bob, s.b, receiver.sessionId, {
      sessionDescription: { type: "answer", sdp: "v=0\r\n" },
    }),
  );
  value(await updated);
  expect(operations().slice(-2)).toEqual(["renegotiate", "tracks/update"]);
});

test("an SDK layer update never reaches the provider while another operation is in flight", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, update, operations } = await subscribedCamera(s);
  let updated: ReturnType<typeof update> | undefined;
  let during: string[] = [];
  s.beforeAllocation(async () => {
    updated = update();
    await Bun.sleep(400);
    during = operations();
  });
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
  s.beforeAllocation(async () => {});
  expect(during).not.toContain("tracks/update");
  value(await updated!);
  expect(operations().slice(-2)).toEqual(["tracks/new", "tracks/update"]);
});

test("an SDK layer update gives up after a bounded wait for an unanswered offer", async () => {
  const s = await fixture();
  const { sdk, receiver, remote, update, operations, receiverState } = await subscribedCamera(s);
  s.failPulls([], true);
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("audio")] }, {}));
  expect(await update()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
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

async function fixture(options: { ice?: MeetingIce; now?: () => number } = {}) {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Call",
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
  const sessions = new Map<string, { mid: string; trackName: string; status: string }[]>();
  const inspections = new Map<string, number>();
  let sessionCount = 0;
  let failAllocation = false;
  let failClosure = false;
  let failUpdate = false;
  let failedPulls = new Set<string>();
  let offerPulls = false;
  const mediaRequests: { path: string; body: unknown }[] = [];
  let beforeAllocation: (() => Promise<void>) | undefined;
  const sfu = createCloudflareSfu({ appId: "test", appSecret: "test" }, async (url, init) => {
    if (url.endsWith("/sessions/new")) {
      const sessionId = `session-${++sessionCount}`;
      sessions.set(sessionId, []);
      return Response.json({ sessionId });
    }
    const sessionId = /\/sessions\/([^/]+)/.exec(url)?.[1];
    if (!sessionId) throw new Error("Expected a provider session path.");
    if (init?.method === "GET") {
      inspections.set(sessionId, (inspections.get(sessionId) ?? 0) + 1);
      return Response.json({ tracks: sessions.get(sessionId) ?? [] });
    }
    const json = z.string().parse(init?.body);
    mediaRequests.push({ path: url.split("/sessions/")[1]!, body: JSON.parse(json) });
    if (url.endsWith("/renegotiate")) return Response.json({});
    const body = z
      .object({
        tracks: z.array(
          z.object({
            mid: z.string().optional(),
            trackName: z.string().default(""),
            sessionId: z.string().optional(),
          }),
        ),
      })
      .parse(JSON.parse(json));
    if (url.endsWith("/tracks/new")) {
      await beforeAllocation?.();
      if (failAllocation) return Response.json({ errorCode: "internal_error" });
      const allocated = sessions.get(sessionId)!.length;
      const tracks = body.tracks
        .filter((t) => !failedPulls.has(t.trackName))
        .map((t, index) => ({
          ...t,
          mid: t.mid ?? String(allocated + index),
          status: "active",
        }));
      sessions.get(sessionId)!.push(...tracks);
      return Response.json({
        tracks: [
          ...tracks,
          ...body.tracks
            .filter((t) => failedPulls.has(t.trackName))
            .map((t) => ({
              trackName: t.trackName,
              sessionId: t.sessionId,
              errorCode: "not_found",
            })),
        ],
        sessionDescription: { type: offerPulls ? "offer" : "answer", sdp: "answer" },
        requiresImmediateRenegotiation: offerPulls,
      });
    }
    if (url.endsWith("/tracks/update"))
      return Response.json({
        tracks: body.tracks.map((track) => ({
          mid: track.mid,
          errorCode: failUpdate ? "update_track_error" : undefined,
        })),
        requiresImmediateRenegotiation: false,
      });
    if (url.endsWith("/tracks/close")) {
      if (!failClosure)
        for (const track of sessions.get(sessionId) ?? [])
          if (body.tracks.some((t) => t.mid === track.mid)) track.status = "inactive";
      return Response.json({
        tracks: body.tracks.map((t) => ({
          mid: t.mid,
          errorCode: failClosure ? "internal_error" : undefined,
        })),
        sessionDescription: { type: "answer", sdp: "answer" },
      });
    }
    throw new Error("Unexpected provider operation.");
  });
  const service = createMeetingService({
    db: f.db,
    sfu,
    publish: async (committed) => committed.result,
    ...options,
  });
  const target = { organizationId: f.orgA, conversationId: channel.id };
  value(await service.enable(alice, target));
  const joinedAlice = value(await service.join(alice, target));
  const joinedBob = value(await service.join(bob, target));
  const a = {
    ...target,
    callId: joinedAlice.snapshot.call!.id,
    participantId: joinedAlice.participantId,
  };
  const b = { ...target, callId: a.callId, participantId: joinedBob.participantId };
  const sender = value(await service.session(alice, { ...a, direction: "send" }));
  const receiver = value(await service.session(alice, { ...a, direction: "receive" }));
  const ready = {
    ...b,
    receiveAudio: true,
    receiveVideo: false,
    receiveScreen: false,
    demands: [{ participantId: a.participantId, kind: "audio" as const }],
  };
  value(await service.heartbeat(bob, ready));
  const publish = (connectionId = sender.connectionId, mid = "0") =>
    service.publish(alice, {
      ...a,
      connectionId,
      sessionDescription: offer(mid),
      tracks: [{ kind: "audio", mid }],
    });
  return {
    alice,
    bob,
    a,
    b,
    sender,
    receiver,
    ready,
    service,
    publish,
    sessions,
    inspections,
    mediaRequests,
    failUpdate: () => {
      failUpdate = true;
    },
    failAllocation: () => {
      failAllocation = true;
    },
    failClosure: (fail: boolean) => {
      failClosure = fail;
    },
    failPulls: (trackNames: string[], offer = false) => {
      failedPulls = new Set(trackNames);
      offerPulls = offer;
    },
    beforeAllocation: (hook: () => Promise<void>) => {
      beforeAllocation = hook;
    },
  };
}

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
    ice: { issue },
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
  expect(playing.state).toBe("active");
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
  expect(pending.providerSessionId).toBeTruthy();
  expect(pending.operationId).toBeTruthy();
  await f.db
    .update(meetingConnections)
    .set({ operationUntil: new Date(0), cleanupAt: new Date(0) })
    .where(eq(meetingConnections.id, state.sender.connectionId));
  await state.service.cleanup();
  const [finished] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(finished.providerSessionId).toBeNull();
  expect(finished.operationId).toBeNull();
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
    // Scoped cleanup must not wait for a previously scheduled retry.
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
  expect(pending.retiredAt).toBeInstanceOf(Date);
  expect(pending.providerSessionId).toBeTruthy();
  state.failClosure(false);
  await f.db.update(meetingConnections).set({ cleanupAt: new Date(0) });
  await state.service.cleanup();
  const [finished] = await f.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.id, state.sender.connectionId));
  expect(finished.providerSessionId).toBeNull();
});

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
