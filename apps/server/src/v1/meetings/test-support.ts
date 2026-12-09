import type { ServiceResult } from "@substrate/contracts/result";

import { meetingConnections, meetingTracks } from "../../../../../packages/database/src/schema";
import type { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createMeetingIce, type MeetingIce } from "./ice/turn";
import { createMeetingService } from "./service";
import { createCloudflareSfu } from "./sfu/sfu";
import { eq } from "drizzle-orm";
import { z } from "zod";

type Fixture = ReturnType<typeof setupDatabase>;
export type MeetingFixture = Awaited<ReturnType<typeof meetingFixture>>;

export function value<T>(result: ServiceResult<T>) {
  if (!result.success) throw new Error(result.error.code);
  return result.data;
}
export const offer = (mid = "0") => ({
  type: "offer" as const,
  sdp: `v=0\r\nm=audio 9 RTP/AVP 111\r\na=mid:${mid}\r\na=sendonly\r\n`,
});

export async function meetingFixture(
  f: Fixture,
  options: { ice?: Pick<MeetingIce, "issue"> & Partial<MeetingIce>; now?: () => number } = {},
) {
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
  let intercept: ((path: string) => Promise<Response | undefined>) | undefined;
  const sfu = createCloudflareSfu({ appId: "test", appSecret: "test" }, async (url, init) => {
    const intercepted = await intercept?.(url.split("/sessions/")[1]!);
    if (intercepted) return intercepted;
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
      const tracks = sessions.get(sessionId) ?? [];
      // The SFU reports a track that is absent or already closed as close_track_error.
      const open = (mid?: string) =>
        tracks.some((track) => track.mid === mid && track.status !== "inactive");
      const results = body.tracks.map((t) => {
        if (!open(t.mid)) return { mid: t.mid, errorCode: "close_track_error" };
        return { mid: t.mid, errorCode: failClosure ? "internal_error" : undefined };
      });
      if (!failClosure)
        for (const track of tracks)
          if (body.tracks.some((t) => t.mid === track.mid)) track.status = "inactive";
      return Response.json({
        tracks: results,
        sessionDescription: { type: "answer", sdp: "answer" },
      });
    }
    throw new Error("Unexpected provider operation.");
  });
  const service = createMeetingService({
    db: f.db,
    sfu,
    publish: async (committed) => committed.result,
    now: options.now,
    ice: { ...createMeetingIce(), ...options.ice },
  });
  const target = { organizationId: f.orgA, conversationId: channel.id };
  value(await service.enable(alice, target));
  const joinedAlice = value(await service.join(alice, target));
  const joinedBob = value(await service.join(bob, target));
  const a = {
    sources: { microphone: false, camera: false, screen: false },
    ...target,
    callId: joinedAlice.snapshot.call!.id,
    participantId: joinedAlice.participantId,
  };
  const b = {
    ...target,
    sources: { microphone: false, camera: false, screen: false },
    callId: a.callId,
    participantId: joinedBob.participantId,
  };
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
    db: f.db,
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
    /**
     * Runs before the next provider request whose path ends with the suffix. Its response,
     * if any, replaces the fake provider's.
     */
    interceptNext: (suffix: string, respond: () => Promise<Response | undefined>) => {
      intercept = async (path) => {
        if (!path.endsWith(suffix)) return undefined;
        intercept = undefined;
        return respond();
      };
    },
  };
}

export async function publishNative(s: MeetingFixture, kinds: ("audio" | "video")[] = ["audio"]) {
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
  const [connection] = await s.db
    .select()
    .from(meetingConnections)
    .where(eq(meetingConnections.providerSessionId, receiver.sessionId));
  // The SDK matches pull results by these two fields.
  const key = (kind: string) => ({ trackName: `native-${kind}`, sessionId: sender.sessionId });
  const remote = (kind: string) => ({ location: "remote" as const, ...key(kind) });
  const receiverState = async () => ({
    connection: (
      await s.db.select().from(meetingConnections).where(eq(meetingConnections.id, connection!.id))
    )[0],
    tracks: (
      await s.db.select().from(meetingTracks).where(eq(meetingTracks.connectionId, connection!.id))
    ).map((track) => ({ kind: track.kind, state: track.state })),
  });
  return { sdk, sender, receiver, key, remote, receiverState };
}

export async function subscribedCamera(s: MeetingFixture) {
  const native = await publishNative(s, ["audio", "video"]);
  const { sdk, receiver, remote } = native;
  value(await sdk.tracks(s.bob, s.b, receiver.sessionId, { tracks: [remote("video")] }, {}));
  const update = (scope = s.bob) =>
    sdk.quality(scope, s.b, receiver.sessionId, {
      tracks: [{ ...remote("video"), mid: "0", simulcast: { preferredRid: "l" } }],
    });
  /** Runs the update and reports each of its session reads that finds the connection busy. */
  const watchedUpdate = (onBusyRead: (reads: number) => void) => {
    const meetings = s.bob.repositories.meetings;
    let reads = 0;
    const resolveSession: typeof meetings.resolveSession = async (...args) => {
      const read = await meetings.resolveSession(...args);
      if (read.result.operationId || read.result.needsAnswer) onBusyRead(++reads);
      return read;
    };
    return update({
      ...s.bob,
      repositories: { ...s.bob.repositories, meetings: { ...meetings, resolveSession } },
    });
  };
  const operations = () =>
    s.mediaRequests.map((request) => request.path.split("/").slice(1).join("/"));
  return { ...native, update, watchedUpdate, operations };
}
