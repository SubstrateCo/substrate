import { ApiError, readResult } from "@substrate/contracts/http-result";
import type {
  MeetingDirection,
  MeetingSnapshot,
  meetingParticipantInput,
} from "@substrate/contracts/meetings";

import { PublicationChangedError } from "./publication-changed";
import { createReceiverDemandWriter } from "./receiver-demand";
import { mediaFromSnapshot, sourceKinds } from "./snapshot";
import type { MeetingMediaSignaling } from "./types";
import { api } from "@/api/client";
import {
  closeMeetingTracks,
  getMeeting,
  getMeetingIceServers,
  heartbeatMeeting,
  publishMeetingTracks,
  renegotiateMeeting,
  subscribeMeetingTracks,
  setMeetingQuality,
} from "@/api/meetings/requests";
import type { z } from "zod";

type Participant = z.input<typeof meetingParticipantInput>;

/** Adapt authenticated application track IDs to the Cloudflare SDP exchange. */
export function createMeetingMediaSignaling(
  participant: Participant,
  onSnapshot: (snapshot: MeetingSnapshot) => void,
): MeetingMediaSignaling {
  const connections = new Map<
    string,
    {
      direction: MeetingDirection;
      generation: number;
      tracks: Map<string, string>;
    }
  >();
  let queue: Promise<void> = Promise.resolve();
  // Keep heartbeat writes and generation cleanup ordered with media mutations.
  function request<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const result = queue.then(() => operation(AbortSignal.timeout(15_000)));
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  function connection(id: string) {
    const value = connections.get(id);
    if (!value) throw new Error("Unknown meeting media connection.");
    return value;
  }
  const writeReceiverDemand = createReceiverDemandWriter((readLatest) =>
    request(async (signal) => {
      // Read at dispatch: a queued renewal cannot replay obsolete hidden-stage demand.
      const demand = readLatest();
      const snapshot = await heartbeatMeeting({
        data: {
          ...participant,
          receiveAudio: demand.some((item) => item.source === "microphone"),
          receiveVideo: demand.some((item) => item.source === "camera"),
          receiveScreen: demand.some((item) => item.source === "screen"),
          demands: demand.map((item) => ({
            participantId: item.participantId,
            kind: sourceKinds[item.source],
          })),
        },
        signal,
      });
      onSnapshot(snapshot);
      const activeIds = new Set(snapshot.call?.tracks.map((track) => track.id) ?? []);
      const closedPublications = [];
      for (const [connectionId, current] of connections) {
        if (current.direction !== "send") continue;
        for (const [mid, trackId] of current.tracks) {
          if (!activeIds.has(trackId)) closedPublications.push({ connectionId, mid });
        }
      }
      return { closedPublications };
    }),
  );
  return {
    getIceServers: () =>
      request(
        async (signal) =>
          (
            await getMeetingIceServers({
              data: participant,
              signal,
            })
          ).iceServers,
      ),
    createSession: (direction, generation) =>
      request(async (signal) => {
        // A superseded allocation may have completed while a replacement was queued.
        // Retire that direction before creating its replacement, not after it.
        for (const [id, previous] of connections) {
          if (previous.direction !== direction || previous.generation >= generation) continue;
          const closure = await readResult(
            api.meetings.discard.$post(
              {
                json: { ...participant, direction, connectionId: id },
              },
              { init: { signal } },
            ),
          );
          onSnapshot(closure.snapshot);
          if (!closure.canReopen)
            throw new Error("The previous media connection is still closing.");
          connections.delete(id);
        }
        const result = await readResult(
          api.meetings.session.$post(
            {
              json: { ...participant, direction },
            },
            { init: { signal } },
          ),
        );
        connections.set(result.connectionId, {
          direction,
          generation,
          tracks: new Map<string, string>(),
        });
        return { sessionId: result.connectionId };
      }),
    addTracks: (id, input) =>
      request(async (signal) => {
        const current = connection(id);
        let result;
        if (current.direction === "send") {
          if (input.sessionDescription?.type !== "offer")
            throw new Error("Publication requires an offer.");
          const tracks = input.tracks.map((track) => {
            if (track.location !== "local")
              throw new Error("Cannot subscribe on the send connection.");
            return { kind: sourceKinds[track.source], mid: track.mid };
          });
          result = await publishMeetingTracks({
            data: {
              ...participant,
              connectionId: id,
              sessionDescription: { ...input.sessionDescription, type: "offer" },
              tracks,
            },
            signal,
          });
        } else {
          const trackIds = input.tracks.map((track) => {
            if (track.location !== "remote")
              throw new Error("Cannot publish on the receive connection.");
            return track.trackId;
          });
          try {
            result = await subscribeMeetingTracks({
              data: {
                ...participant,
                connectionId: id,
                trackIds,
                lowTrackIds: input.tracks.flatMap((track) =>
                  track.location === "remote" && track.quality === "low" ? [track.trackId] : [],
                ),
              },
              signal,
            });
          } catch (error) {
            if (!(error instanceof ApiError) || error.code !== "CONFLICT") throw error;
            const snapshot = await getMeeting({ data: participant, signal });
            onSnapshot(snapshot);
            const { publications } = mediaFromSnapshot(snapshot, participant.participantId);
            if (trackIds.some((trackId) => !publications.some((item) => item.id === trackId))) {
              throw new PublicationChangedError(publications);
            }
            // Do not retry an uncertain SFU allocation with the same track IDs.
            throw error;
          }
        }
        for (const track of result.tracks) {
          if (track.mid) current.tracks.set(track.mid, track.id);
        }
        return result;
      }),
    setQuality: (id, tracks) =>
      request(async (signal) => {
        const current = connection(id);
        await setMeetingQuality({
          data: {
            ...participant,
            connectionId: id,
            tracks: tracks.map(({ mid, quality }) => {
              const trackId = current.tracks.get(mid);
              if (!trackId) throw new Error("Unknown meeting media track.");
              return { trackId, quality };
            }),
          },
          signal,
        });
      }),
    renegotiate: (id, description) =>
      request(async (signal) => {
        if (description.type !== "answer") throw new Error("Renegotiation requires an answer.");
        return renegotiateMeeting({
          data: {
            ...participant,
            direction: connection(id).direction,
            connectionId: id,
            sessionDescription: { ...description, type: "answer" },
          },
          signal,
        });
      }),
    closeTracks: (id, input) =>
      request(async (signal) => {
        const current = connection(id);
        const trackIds = input.tracks.map(({ mid }) => {
          const trackId = current.tracks.get(mid);
          if (!trackId) throw new Error("Unknown meeting media track.");
          return trackId;
        });
        const closure = await closeMeetingTracks({
          data: { ...participant, direction: current.direction, connectionId: id, trackIds },
          signal,
        });
        if (closure.status === "closed") {
          for (const track of input.tracks) current.tracks.delete(track.mid);
        }
        onSnapshot(closure.snapshot);
        return closure;
      }),
    discardSession: (id) =>
      request(async (signal) => {
        const current = connections.get(id);
        if (!current) return;
        const closure = await readResult(
          api.meetings.discard.$post(
            {
              json: { ...participant, direction: current.direction, connectionId: id },
            },
            { init: { signal } },
          ),
        );
        connections.delete(id);
        onSnapshot(closure.snapshot);
      }),
    setReceiverDemand: writeReceiverDemand,
  };
}
