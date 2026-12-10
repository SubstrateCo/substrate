import type {
  MeetingMediaResult,
  MeetingDirection,
  meetingConnectionInput,
  meetingSessionInput,
  meetingCloseInput,
  meetingCallInput,
  meetingHeartbeatInput,
  meetingParticipantInput,
  meetingPublishInput,
  meetingRenegotiateInput,
  meetingSubscribeInput,
  meetingQualityInput,
  meetingTargetInput,
  meetingJoinInput,
} from "@substrate/contracts/meetings";
import { ConflictError } from "@substrate/database";
import {
  finishMeetingCleanup,
  claimMeetingCleanup,
  hasMeetingWork,
  meetingCleanupWork,
  sweepMeetingState,
  meetingTurnCleanupWork,
  finishMeetingTurnCleanup,
  type Database,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { createMeetingIceLimit } from "./ice/limit";
import type { MeetingIce } from "./ice/turn";
import { createPartytracksService } from "./partytracks-service";
import { cleanupSfuConnection } from "./sfu/cleanup";
import { validateMediaDescription, validatePublication } from "./sfu/publication";
import { SfuError, type MeetingSfu, type SfuTrack } from "./sfu/sfu";
import type { z } from "zod";

type Target = z.output<typeof meetingTargetInput>;
type Participant = z.output<typeof meetingParticipantInput>;

export function createMeetingService({
  db,
  publish,
  sfu,
  ice,
  now,
}: {
  db: Database;
  publish: CommittedPublisher;
  sfu: MeetingSfu;
  ice: MeetingIce;
  now?: () => number;
}) {
  const limitIce = createMeetingIceLimit(now);
  async function revokeIssued(username?: string) {
    if (username) await ice.revoke(username).catch(() => undefined);
  }
  async function requireSfuFor(scope: WorkspaceScope, conversationId: string) {
    if (!sfu.available) {
      await scope.repositories.meetings.verifyAccess(conversationId);
    }
    sfu.requireAvailable();
    return sfu;
  }
  async function media(
    scope: WorkspaceScope,
    input: Participant & { connectionId: string },
    operation: "publish" | "subscribe" | "renegotiate",
    data:
      | z.output<typeof meetingPublishInput>
      | z.input<typeof meetingSubscribeInput>
      | z.output<typeof meetingRenegotiateInput>,
  ): Promise<MeetingMediaResult> {
    const provider = await requireSfuFor(scope, input.conversationId);
    const repository = scope.repositories.meetings;
    let direction: MeetingDirection | undefined;
    if (operation === "publish") direction = "send";
    else if (operation === "subscribe") direction = "receive";
    else if ("direction" in data) direction = data.direction;
    let allocation:
      | z.output<typeof meetingPublishInput>
      | z.input<typeof meetingSubscribeInput>
      | undefined;
    if ("tracks" in data || "trackIds" in data) allocation = data;
    const reserved = await repository
      .reserve(input, operation, allocation, direction)
      .then(publish);
    const operationId = reserved.operationId;
    try {
      if (operation === "publish" && "tracks" in data)
        validatePublication(data.sessionDescription.sdp, data.tracks, reserved.allowedSending);
      if (operation === "renegotiate" && "sessionDescription" in data)
        validateMediaDescription(data.sessionDescription.sdp, reserved.allowedSending);
      let sessionId = reserved.connection.sessionId;
      if (!sessionId) {
        sessionId = await provider.createSession();
        await repository
          .attachSession(reserved.connection.id, operationId, sessionId, provider.appId)
          .then(publish);
      }
      const tracks: SfuTrack[] = reserved.allocations.map((allocation) => {
        if (!allocation.sourceTrackId)
          return { location: "local", mid: allocation.mid!, trackName: allocation.id };
        const source = reserved.sources.find((s) => s.id === allocation.sourceTrackId);
        if (!source?.sessionId) throw new ConflictError("The publication changed. Try again.");
        const track: SfuTrack = {
          location: "remote",
          sessionId: source.sessionId,
          trackName: source.id,
        };
        if (source.kind === "video")
          track.simulcast = {
            preferredRid:
              "lowTrackIds" in data && data.lowTrackIds?.includes(source.id) ? "l" : "h",
            priorityOrdering: "none",
            ridNotAvailable: "asciibetical",
          };
        return track;
      });
      const result =
        operation === "renegotiate" && "sessionDescription" in data
          ? await provider.renegotiate(sessionId, data.sessionDescription)
          : await provider.tracks(
              sessionId,
              tracks,
              operation === "publish" && "sessionDescription" in data
                ? data.sessionDescription
                : undefined,
            );
      const mids = reserved.allocations.map((allocation) => {
        const name = allocation.sourceTrackId ?? allocation.id;
        const track = result.tracks?.find((t) => t.trackName === name);
        if (!track?.mid || track.errorCode) throw new SfuError();
        return { id: allocation.id, mid: track.mid };
      });
      await repository
        .finish(
          input,
          operationId,
          mids,
          result.requiresImmediateRenegotiation ?? false,
          reserved.connection.direction,
        )
        .then(publish);
      return {
        sessionDescription: result.sessionDescription,
        requiresImmediateRenegotiation: result.requiresImmediateRenegotiation ?? false,
        tracks: reserved.allocations.map((t) => ({
          id: t.id,
          kind: t.kind,
          mid: mids.find((m) => m.id === t.id)?.mid,
        })),
      };
    } catch (error) {
      // Retire only this generation. The other direction and participant stay live.
      await repository.fail(reserved.connection.id, operationId).then(publish);
      if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
      throw error;
    }
  }
  async function cleanupTurn(scope?: string | { endpointId?: string; callId?: string }) {
    if (ice.canRevoke) {
      const processed = new Set<string>();
      for (let batch = 0; batch < 5; batch++) {
        const work = (await meetingTurnCleanupWork(db, scope, 50 + processed.size))
          .filter((endpoint) => !processed.has(endpoint.endpointId))
          .slice(0, 50);
        if (!work.length) break;
        for (const { endpointId, username } of work) {
          processed.add(endpointId);
          if (!username) continue;
          try {
            await ice.revoke(username);
            await finishMeetingTurnCleanup(db, endpointId, username).then(publish);
          } catch {
            // Retain the username for the next cleanup pass. Never log relay credentials.
          }
        }
        if (work.length < 50) break;
      }
    }
  }
  async function cleanupSfu(scope?: string | { endpointId?: string; callId?: string }) {
    if (!sfu.available) return;
    const processed = new Set<string>();
    for (let batch = 0; batch < 5; batch++) {
      const work = (await meetingCleanupWork(db, scope, 50 + processed.size))
        .filter(({ connection }) => !processed.has(connection.id))
        .slice(0, 50);
      if (!work.length) break;
      const results = await Promise.allSettled(
        work.map(async ({ connection, tracks }) => {
          processed.add(connection.id);
          if (!connection.providerSessionId) return;
          if (!connection.retiredAt && connection.operationId) return;
          const claim = await claimMeetingCleanup(db, connection);
          if (!claim) return;
          try {
            const uncertain =
              !!connection.operationId &&
              (!connection.operationUntil || connection.operationUntil.getTime() > Date.now());
            const result = await cleanupSfuConnection(
              sfu,
              connection.providerSessionId,
              tracks,
              !!connection.retiredAt,
              uncertain,
            );
            await finishMeetingCleanup(
              db,
              connection.id,
              result.closedTrackIds,
              result.sessionGone,
              claim.operationId,
            ).then(publish);
          } catch {
            // Keep durable work for the next sweep. Do not leak provider responses or SDP.
            await finishMeetingCleanup(db, connection.id, [], false, claim.operationId).then(
              publish,
            );
          }
        }),
      );
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      if (work.length < 50) break;
    }
  }
  async function cleanup(scope?: string | { endpointId?: string; callId?: string }) {
    const results = await Promise.allSettled([cleanupTurn(scope), cleanupSfu(scope)]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  return {
    partytracks: createPartytracksService({ db, publish, sfu }),
    enable(this: void, scope: WorkspaceScope, input: Target) {
      return serviceResult(() =>
        scope.repositories.meetings.enable(input.conversationId).then(publish),
      );
    },
    snapshot(this: void, scope: WorkspaceScope, input: Target) {
      return serviceResult(async () => {
        const snapshot = await scope.repositories.meetings.snapshot(
          input.conversationId,
          input.threadId,
        );
        return sfu.available
          ? snapshot
          : {
              ...snapshot,
              availability: "unavailable" as const,
              unavailableReason: "Meeting media is not configured on this server.",
            };
      });
    },
    join(this: void, scope: WorkspaceScope, input: z.output<typeof meetingJoinInput>) {
      return serviceResult(async () => {
        // Verify eligibility before issuing relay credentials, and recheck on admission.
        await scope.repositories.meetings.verifyAccess(input.conversationId, input.threadId);
        sfu.requireAvailable();
        limitIce(scope.userId);
        const issued = await ice.issue(scope.organizationId);
        try {
          const { replacedParticipantIds, ...joined } = await scope.repositories.meetings
            .join(
              input.conversationId,
              issued.username,
              input.threadId,
              input.callId,
              input.durationMinutes,
            )
            .then(publish);
          // Admission retires only this person's replaced endpoints. Other pending cleanup
          // belongs to the sweeper, not the new participant's connection critical path.
          await Promise.all(
            replacedParticipantIds.map((endpointId) =>
              cleanup({ endpointId }).catch(() => undefined),
            ),
          );
          return { ...joined, iceServers: issued.iceServers };
        } catch (error) {
          await revokeIssued(issued.username);
          throw error;
        }
      });
    },
    ice(this: void, scope: WorkspaceScope, input: Participant) {
      return serviceResult(async () => {
        await requireSfuFor(scope, input.conversationId);
        const current = await scope.repositories.meetings.ice(input).then(publish);
        limitIce(scope.userId);
        const issued = await ice.issue(scope.organizationId);
        try {
          // Keep the live credential usable if replacement issuance fails.
          if (current.turnUsername) await ice.revoke(current.turnUsername);
          await scope.repositories.meetings
            .storeIce(input, current.turnUsername, issued.username)
            .then(publish);
          return { iceServers: issued.iceServers };
        } catch (error) {
          await revokeIssued(issued.username);
          throw error;
        }
      });
    },
    session(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof meetingSessionInput>,
      replace = false,
    ) {
      return serviceResult(async () => {
        const provider = await requireSfuFor(scope, input.conversationId);
        const repository = scope.repositories.meetings;
        const reserved = await repository
          .reserve(input, replace ? "replace" : "connect", undefined, input.direction)
          .then(publish);
        try {
          if (!reserved.connection.sessionId) {
            const sessionId = await provider.createSession();
            await repository
              .attachSession(
                reserved.connection.id,
                reserved.operationId,
                sessionId,
                provider.appId,
              )
              .then(publish);
          }
          await repository
            .finish(
              { ...input, connectionId: reserved.connection.id },
              reserved.operationId,
              [],
              false,
              input.direction,
            )
            .then(publish);
          return { connectionId: reserved.connection.id, direction: input.direction };
        } catch (error) {
          await repository.fail(reserved.connection.id, reserved.operationId).then(publish);
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        }
      });
    },
    discard(this: void, scope: WorkspaceScope, input: z.output<typeof meetingConnectionInput>) {
      return serviceResult(async () => {
        await scope.repositories.meetings.discard(input).then(publish);
        await cleanup(input.connectionId);
        return {
          ...(await scope.repositories.meetings.closure(input).then(publish)),
          canReopen: true,
        };
      });
    },
    heartbeat(this: void, scope: WorkspaceScope, input: z.output<typeof meetingHeartbeatInput>) {
      return serviceResult(() => scope.repositories.meetings.heartbeat(input).then(publish));
    },
    leave(this: void, scope: WorkspaceScope, input: Participant) {
      return serviceResult(async () => {
        const result = await scope.repositories.meetings.leave(input).then(publish);
        await cleanup({ endpointId: input.participantId });
        return result;
      });
    },
    end(this: void, scope: WorkspaceScope, input: z.output<typeof meetingCallInput>) {
      return serviceResult(async () => {
        const result = await scope.repositories.meetings.end(input).then(publish);
        await cleanup({ callId: input.callId });
        return result;
      });
    },
    remove(this: void, scope: WorkspaceScope, input: Participant) {
      return serviceResult(async () => {
        const result = await scope.repositories.meetings.remove(input).then(publish);
        await cleanup({ endpointId: input.participantId });
        return result;
      });
    },
    close(this: void, scope: WorkspaceScope, input: z.output<typeof meetingCloseInput>) {
      return serviceResult(async () => {
        await scope.repositories.meetings.close(input).then(publish);
        await cleanup(input.connectionId);
        const result = await scope.repositories.meetings.closure(input).then(publish);
        return { ...result, canReopen: result.status === "closed" };
      });
    },
    publish(this: void, scope: WorkspaceScope, input: z.output<typeof meetingPublishInput>) {
      return serviceResult(() => media(scope, input, "publish", input));
    },
    subscribe(this: void, scope: WorkspaceScope, input: z.input<typeof meetingSubscribeInput>) {
      return serviceResult(() => media(scope, input, "subscribe", input));
    },
    quality(this: void, scope: WorkspaceScope, input: z.output<typeof meetingQualityInput>) {
      return serviceResult(async () => {
        const provider = await requireSfuFor(scope, input.conversationId);
        const repository = scope.repositories.meetings;
        const reserved = await repository
          .reserve(
            input,
            "quality",
            undefined,
            "receive",
            input.tracks.map((track) => track.trackId),
          )
          .then(publish);
        try {
          if (!reserved.connection.sessionId)
            throw new ConflictError("The media connection changed.");
          await provider.update(
            reserved.connection.sessionId,
            reserved.allocations.map((track) => {
              const source = reserved.sources.find((source) => source.id === track.sourceTrackId);
              if (!source?.sessionId || !track.mid)
                throw new ConflictError("The publication changed. Try again.");
              return {
                location: "remote",
                mid: track.mid,
                sessionId: source.sessionId,
                trackName: source.id,
                simulcast: {
                  preferredRid:
                    input.tracks.find((item) => item.trackId === track.id)?.quality === "low"
                      ? "l"
                      : "h",
                  priorityOrdering: "none",
                  ridNotAvailable: "asciibetical",
                },
              };
            }),
          );
          return {};
        } catch (error) {
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        } finally {
          await repository
            .releaseOperation(reserved.connection.id, reserved.operationId)
            .then(publish);
        }
      });
    },
    renegotiate(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof meetingRenegotiateInput>,
    ) {
      return serviceResult(() => media(scope, input, "renegotiate", input));
    },
    /** Whether `sweep` or `cleanup` has anything to do, in one read. */
    hasWork(this: void) {
      return hasMeetingWork(db, { turnCleanup: ice.canRevoke, mediaCleanup: sfu.available });
    },
    async sweep(this: void) {
      for await (const committed of sweepMeetingState(db)) await publish(committed);
    },
    async cleanup(this: void) {
      await cleanup();
    },
    async cleanupSfu(this: void) {
      await cleanupSfu();
    },
    async cleanupTurn(this: void) {
      await cleanupTurn();
    },
  };
}
export type MeetingService = ReturnType<typeof createMeetingService>;
