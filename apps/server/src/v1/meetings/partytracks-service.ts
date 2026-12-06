import type {
  partytracksAnswer,
  partytracksClose,
  partytracksContext,
  partytracksQuality,
  partytracksTracks,
} from "@substrate/contracts/meeting-partytracks";
import type { MeetingTrackKind } from "@substrate/contracts/meetings";
import { AccessDeniedError, ConflictError, ValidationError } from "@substrate/database";
import { finishMeetingCleanup, type Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { validateMediaDescription, validatePublication } from "./sfu/publication";
import { SfuError, type MeetingSfu } from "./sfu/sfu";
import type { z } from "zod";

type Context = z.output<typeof partytracksContext>;
type Target = Context & { connectionId: string; direction: "duplex" };

/**
 * The SFU sends no video when the preferred layer stops, unless it may fall back, and keeps
 * the preferred layer on a weak link unless it may step down.
 */
function withLayerFallback<T extends z.output<typeof partytracksTracks>["tracks"][number]>(
  track: T,
) {
  // Publishers send layers "h" and "l". Either one falls back to the other, and a-z order
  // ranks "h" above "l" when bandwidth is short.
  return track.simulcast
    ? {
        ...track,
        simulcast: {
          priorityOrdering: "asciibetical" as const,
          ridNotAvailable: "asciibetical" as const,
          ...track.simulcast,
        },
      }
    : track;
}

// Cloudflare invalidates a session whose offer stays unanswered for 15 s. Wait well under that.
const busyWaitMs = 5_000;
const busyPollMs = 200;

function busy(
  connection: { operationId: string | null; needsAnswer: boolean },
  untilAnswered: boolean,
) {
  return !!connection.operationId || (untilAnswered && connection.needsAnswer);
}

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
  /**
   * Cloudflare requires one mutation at a time per session, and later mutations wait behind
   * an unanswered SFU offer. Wait briefly for the connection, then let the reservation decide.
   */
  async function freeConnectionFor(
    scope: WorkspaceScope,
    context: Context,
    sessionId: string,
    untilAnswered: boolean,
    deadline = Date.now() + busyWaitMs,
  ) {
    for (;;) {
      const connection = await connectionFor(scope, context, sessionId);
      if (!busy(connection, untilAnswered) || Date.now() >= deadline) return connection;
      await Bun.sleep(busyPollMs);
    }
  }
  /**
   * A definite SFU rejection left the session as it was. Free this attempt and keep the
   * connection: the SDK retries a push or pull. Reports false if the connection must retire.
   */
  async function release(
    scope: WorkspaceScope,
    target: Target,
    operationId: string,
    allocations: readonly { id: string }[] = [],
  ) {
    const repository = scope.repositories.meetings;
    const trackIds = allocations.map((track) => track.id);
    try {
      if (trackIds.length) {
        // The SFU allocated nothing, so these rows close without provider cleanup.
        await repository.close({ ...target, trackIds }).then(publish);
        await finishMeetingCleanup(db, target.connectionId, trackIds, false, operationId).then(
          publish,
        );
      } else await repository.releaseOperation(target.connectionId, operationId).then(publish);
      return true;
    } catch {
      return false;
    }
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
          const target = {
            ...context,
            connectionId: reserved.connection.id,
            direction: "duplex" as const,
          };
          const released =
            error instanceof SfuError &&
            error.rejected &&
            (await release(scope, target, reserved.operationId));
          if (!released)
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
      /** The client reports in heartbeats when its pushes send media. */
      announce = false,
    ) {
      return serviceResult(async () => {
        const provider = await providerFor(scope, context);
        const repository = scope.repositories.meetings;
        const connection = await freeConnectionFor(scope, context, sessionId, true);
        const target = { ...context, connectionId: connection.id, direction: "duplex" as const };
        const local = input.tracks.every((track) => track.location === "local");
        const remote = input.tracks.every((track) => track.location === "remote");
        if (!local && !remote)
          throw new ValidationError("The tracks do not belong to this media session.");
        let reserved;
        let requested = input.tracks;
        if (local) {
          if (input.sessionDescription?.type !== "offer")
            throw new ValidationError("A publication requires an offer.");
          if (input.tracks.length > 3)
            throw new ValidationError("A publication accepts at most three tracks.");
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
              // For clients older than the announce header: list on activation, not on sending.
              announce,
            )
            .then(publish);
        } else {
          if (input.sessionDescription)
            throw new ValidationError("Remote tracks do not require an offer.");
          let publications;
          try {
            publications = await repository
              .resolvePublications(context, input.tracks)
              .then(publish);
          } catch (error) {
            if (!(error instanceof AccessDeniedError)) throw error;
            // One ended publication must not fail the other pulls the SDK batched with it.
            const resolved = [];
            for (const track of input.tracks.length > 1 ? input.tracks : []) {
              try {
                const [publication] = await repository
                  .resolvePublications(context, [track])
                  .then(publish);
                resolved.push({ track, publication: publication! });
              } catch (trackError) {
                if (!(trackError instanceof AccessDeniedError)) throw trackError;
              }
            }
            if (!resolved.length) {
              // With no tracks, this checks only that the caller is still a participant.
              await repository.resolvePublications(context, []).then(publish);
              // The SDK retries a pull only when a successful response omits its track.
              return { tracks: [] };
            }
            requested = resolved.map((item) => item.track);
            publications = resolved.map((item) => item.publication);
          }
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
          const result = await provider.tracks(
            sessionId,
            local ? requested : requested.map(withLayerFallback),
            input.sessionDescription,
          );
          if (
            (local && result.sessionDescription?.type !== "answer") ||
            (result.requiresImmediateRenegotiation && result.sessionDescription?.type !== "offer")
          )
            throw new SfuError();
          const failed: string[] = [];
          const mids = reserved.allocations.flatMap((allocation) => {
            const source = reserved.sources.find((track) => track.id === allocation.sourceTrackId);
            const pull = local
              ? requested.find((track) => track.mid === allocation.mid)
              : requested.find(
                  (track) =>
                    track.trackName === source?.providerTrackName &&
                    track.sessionId === source.sessionId,
                );
            const track = result.tracks?.find(
              (track) =>
                track.trackName === pull?.trackName &&
                (local ? track.mid === pull?.mid : track.sessionId === pull?.sessionId),
            );
            if (track?.mid && !track.errorCode) return [{ id: allocation.id, mid: track.mid }];
            if (local) throw new SfuError();
            // The provider reports pulls one by one. The SDK retries the ones it does not get.
            failed.push(allocation.id);
            return [];
          });
          if (failed.length) {
            await repository.close({ ...target, trackIds: failed }).then(publish);
            await finishMeetingCleanup(db, connection.id, failed, false).then(publish);
          }
          const needsAnswer = result.requiresImmediateRenegotiation ?? false;
          // A pull whose publication closed meanwhile is lost. Cleanup closes it on the SFU.
          const { lost } = await repository
            .finish(target, reserved.operationId, mids, needsAnswer, "duplex", !local)
            .then(publish);
          if (local) return result;
          const lostMids = mids.filter((mid) => lost.includes(mid.id)).map((mid) => mid.mid);
          const tracks =
            result.tracks?.filter(
              (track) => track.mid && !track.errorCode && !lostMids.includes(track.mid),
            ) ?? [];
          // The SDK retries a pull only when a successful response omits its track.
          return mids.length || needsAnswer ? { ...result, tracks } : { tracks };
        } catch (error) {
          const released =
            error instanceof SfuError &&
            error.rejected &&
            (await release(scope, target, reserved.operationId, reserved.allocations));
          if (!released) await repository.fail(connection.id, reserved.operationId).then(publish);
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
        const connection = await freeConnectionFor(scope, context, sessionId, false);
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
          // Even a definite rejection retires: the SDK never resends an answer, and the SFU
          // invalidates a session whose offer stays unanswered.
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
        const connection = await freeConnectionFor(scope, context, sessionId, true);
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
          // Unconfirmed mids stay closing for the cleanup worker. The answer applies anyway.
          const closed = tracks.flatMap((track) =>
            track.mid && result.closed.includes(track.mid) ? [track.id] : [],
          );
          await finishMeetingCleanup(db, connection.id, closed, false, reserved.operationId).then(
            publish,
          );
          return result.response;
        } catch (error) {
          // After a definite rejection the tracks stay closing for the cleanup worker.
          const released =
            error instanceof SfuError &&
            error.rejected &&
            (await release(scope, target, reserved.operationId));
          if (!released) await repository.fail(connection.id, reserved.operationId).then(publish);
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
        // The SDK sends layer updates outside its own queue and never repeats a rejected one.
        const deadline = Date.now() + busyWaitMs;
        let reserved;
        while (!reserved) {
          await freeConnectionFor(scope, context, sessionId, true, deadline);
          try {
            reserved = await repository
              .reserve(
                target,
                "quality",
                undefined,
                "duplex",
                tracks.map((track) => track.id),
              )
              .then(publish);
          } catch (error) {
            // Another request took the connection first: wait for it again.
            const taken =
              error instanceof ConflictError &&
              busy(await connectionFor(scope, context, sessionId), true);
            if (!taken || Date.now() >= deadline) throw error;
          }
        }
        try {
          return await provider.update(sessionId, input.tracks.map(withLayerFallback));
        } catch (error) {
          if (error instanceof SfuError) throw new ServiceError("CONFLICT", error.message);
          throw error;
        } finally {
          await repository.releaseOperation(connection.id, reserved.operationId).then(publish);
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
