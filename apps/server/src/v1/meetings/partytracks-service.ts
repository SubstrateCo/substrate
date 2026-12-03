import type {
  partytracksAnswer,
  partytracksClose,
  partytracksContext,
  partytracksQuality,
  partytracksTracks,
} from "@substrate/contracts/meeting-partytracks";
import type { MeetingTrackKind } from "@substrate/contracts/meetings";
import { ValidationError } from "@substrate/database";
import { finishMeetingCleanup, type Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope-types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { validateMediaDescription, validatePublication } from "./publication";
import { SfuError, type MeetingSfu } from "./sfu";
import type { z } from "zod";

type Context = z.output<typeof partytracksContext>;

/** Authorize native SFU operations without rewriting SDK session or track metadata. */
export function createPartytracksService({
  db,
  publish,
  sfu,
}: {
  db: Database;
  publish: CommittedPublisher;
  sfu?: MeetingSfu;
}) {
  async function providerFor(scope: WorkspaceScope, context: Context) {
    await scope.repositories.meetings.verifyAccess(context.conversationId);
    if (!sfu) throw new ServiceError("CONFLICT", "Meeting media is not configured on this server.");
    return sfu;
  }
  async function connectionFor(scope: WorkspaceScope, context: Context, sessionId: string) {
    return scope.repositories.meetings
      .resolveSession({ ...context, sessionId, direction: "duplex" })
      .then(publish);
  }
  return {
    session(scope: WorkspaceScope, context: Context) {
      return serviceResult(async () => {
        const provider = await providerFor(scope, context);
        const repository = scope.repositories.meetings;
        const reserved = await repository
          .reserve(context, "replace", undefined, "duplex")
          .then(publish);
        try {
          const sessionId = await provider.createSession();
          await repository
            .attachSession(reserved.connection.id, reserved.operationId, sessionId)
            .then(publish);
          await repository
            .finish(
              { ...context, connectionId: reserved.connection.id },
              reserved.operationId,
              [],
              false,
              "duplex",
            )
            .then(publish);
          return { sessionId };
        } catch (error) {
          await repository.fail(reserved.connection.id, reserved.operationId).then(publish);
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        }
      });
    },
    tracks(
      scope: WorkspaceScope,
      context: Context,
      sessionId: string,
      input: z.output<typeof partytracksTracks>,
      sources: Partial<Record<string, MeetingTrackKind>>,
    ) {
      return serviceResult(async () => {
        const provider = await providerFor(scope, context);
        const repository = scope.repositories.meetings;
        const connection = await connectionFor(scope, context, sessionId);
        const target = { ...context, connectionId: connection.id, direction: "duplex" as const };
        const local = input.tracks.every((track) => track.location === "local");
        const remote = input.tracks.every((track) => track.location === "remote");
        if (!local && !remote)
          throw new ValidationError("The tracks do not belong to this media session.");
        let reserved;
        if (local) {
          if (input.sessionDescription?.type !== "offer" || input.tracks.length > 3)
            throw new ValidationError("A publication requires an offer.");
          const sdp = input.sessionDescription.sdp;
          const tracks = input.tracks.map((track) => {
            if (!track.mid) throw new ValidationError("A publication requires a mid.");
            const kind = sources[track.mid];
            if (!kind) throw new ValidationError("The publication has no capture source.");
            return { mid: track.mid, kind };
          });
          if (new Set(input.tracks.map((track) => track.trackName)).size !== input.tracks.length)
            throw new ValidationError("Duplicate publication names.");
          reserved = await repository
            .reserve(
              target,
              "publish",
              { ...target, tracks, sessionDescription: { type: "offer", sdp } },
              "duplex",
              undefined,
              input.tracks.map((track) => ({ mid: track.mid!, trackName: track.trackName })),
            )
            .then(publish);
        } else {
          if (input.sessionDescription)
            throw new ValidationError("Remote tracks do not require an offer.");
          const publications = await repository
            .resolvePublications(context, input.tracks)
            .then(publish);
          reserved = await repository
            .reserve(
              target,
              "subscribe",
              { ...target, trackIds: publications.map((track) => track.id) },
              "duplex",
            )
            .then(publish);
        }
        try {
          if (local)
            validatePublication(
              input.sessionDescription!.sdp,
              reserved.allocations.map((track) => ({ mid: track.mid!, kind: track.kind })),
              reserved.allowedSending,
            );
          const result = await provider.tracks(sessionId, input.tracks, input.sessionDescription);
          if (
            (local && result.sessionDescription?.type !== "answer") ||
            (result.requiresImmediateRenegotiation && result.sessionDescription?.type !== "offer")
          )
            throw new SfuError();
          const mids = reserved.allocations.map((allocation) => {
            const source = reserved.sources.find((track) => track.id === allocation.sourceTrackId);
            const requested = local
              ? input.tracks.find((track) => track.mid === allocation.mid)
              : input.tracks.find(
                  (track) =>
                    track.trackName === source?.providerTrackName &&
                    track.sessionId === source.sessionId,
                );
            const track = result.tracks?.find(
              (track) =>
                track.trackName === requested?.trackName &&
                (local ? track.mid === requested?.mid : track.sessionId === requested?.sessionId),
            );
            if (!track?.mid || track.errorCode) throw new SfuError();
            return { id: allocation.id, mid: track.mid };
          });
          await repository
            .finish(
              target,
              reserved.operationId,
              mids,
              result.requiresImmediateRenegotiation ?? false,
              "duplex",
            )
            .then(publish);
          return result;
        } catch (error) {
          await repository.fail(connection.id, reserved.operationId).then(publish);
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        }
      });
    },
    answer(
      scope: WorkspaceScope,
      context: Context,
      sessionId: string,
      input: z.output<typeof partytracksAnswer>,
    ) {
      return serviceResult(async () => {
        const provider = await providerFor(scope, context);
        const repository = scope.repositories.meetings;
        const connection = await connectionFor(scope, context, sessionId);
        const target = { ...context, connectionId: connection.id, direction: "duplex" as const };
        const reserved = await repository
          .reserve(target, "renegotiate", undefined, "duplex")
          .then(publish);
        try {
          validateMediaDescription(input.sessionDescription.sdp, reserved.allowedSending);
          const result = await provider.renegotiate(sessionId, input.sessionDescription);
          await repository.finish(target, reserved.operationId, [], false, "duplex").then(publish);
          return result;
        } catch (error) {
          await repository.fail(connection.id, reserved.operationId).then(publish);
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        }
      });
    },
    close(
      scope: WorkspaceScope,
      context: Context,
      sessionId: string,
      input: z.output<typeof partytracksClose>,
    ) {
      return serviceResult(async () => {
        const provider = await providerFor(scope, context);
        const repository = scope.repositories.meetings;
        const connection = await connectionFor(scope, context, sessionId);
        const target = { ...context, connectionId: connection.id, direction: "duplex" as const };
        const mids = input.tracks.map((track) => track.mid);
        const tracks = await repository.resolveMids(target, mids).then(publish);
        const trackIds = tracks.map((track) => track.id);
        const reserved = await repository
          .reserve(target, "close", undefined, "duplex", trackIds)
          .then(publish);
        try {
          validateMediaDescription(
            input.sessionDescription.sdp,
            reserved.allowedSending.filter((track) => !mids.includes(track.mid)),
          );
          await repository.close({ ...target, trackIds }).then(publish);
          const result = await provider.closeNegotiated(sessionId, mids, input.sessionDescription);
          await finishMeetingCleanup(db, connection.id, trackIds, false, reserved.operationId).then(
            publish,
          );
          return result;
        } catch (error) {
          await repository.fail(connection.id, reserved.operationId).then(publish);
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        }
      });
    },
    quality(
      scope: WorkspaceScope,
      context: Context,
      sessionId: string,
      input: z.output<typeof partytracksQuality>,
    ) {
      return serviceResult(async () => {
        const provider = await providerFor(scope, context);
        const repository = scope.repositories.meetings;
        const connection = await connectionFor(scope, context, sessionId);
        const target = { ...context, connectionId: connection.id, direction: "duplex" as const };
        const tracks = await repository
          .resolveMids(
            target,
            input.tracks.map((track) => track.mid),
          )
          .then(publish);
        const publications = await repository
          .resolvePublications(context, input.tracks)
          .then(publish);
        if (
          tracks.some(
            (track, index) =>
              track.sourceTrackId !== publications[index]?.id ||
              track.state !== "active" ||
              track.kind !== "video",
          ) ||
          input.tracks.some((track) => track.location !== "remote")
        )
          throw new ValidationError("The tracks do not match these subscriptions.");
        try {
          return await provider.update(sessionId, input.tracks);
        } catch (error) {
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        }
      });
    },
    discard(scope: WorkspaceScope, context: Context, sessionId: string) {
      return serviceResult(async () => {
        const connection = await connectionFor(scope, context, sessionId);
        await scope.repositories.meetings
          .discard({ ...context, connectionId: connection.id, direction: "duplex" }, true)
          .then(publish);
        return {};
      });
    },
  };
}
