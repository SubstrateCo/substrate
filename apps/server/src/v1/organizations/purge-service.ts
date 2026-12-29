import {
  endOrganizationMeetings,
  endMeetingUsageSessions,
  purgeOrganization,
  type Database,
  type MeetingRelease,
  type OrganizationPurge,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { ObjectStorage } from "../../storage/types";
import type { FileDeletionService } from "../files/deletion";
import type { MeetingIce } from "../meetings/ice/turn";
import { cleanupSfuConnection } from "../meetings/sfu/cleanup";
import type { MeetingSfu } from "../meetings/sfu/sfu";

const batchSize = 500;

/**
 * Deletes an organization end to end: its rows, its stored objects, and the meeting media the
 * provider still holds for it. Every step can run again, so a failed purge is retried whole.
 */
export function createOrganizationPurgeService(deps: {
  db: Database;
  meetingAnalyticsRole?: string;
  publish: CommittedPublisher;
  storage: Pick<ObjectStorage, "removePrefix">;
  deletion: FileDeletionService;
  candidates: { forgetCandidates(objectKeys: string[]): Promise<void> };
  sfu: MeetingSfu;
  ice: MeetingIce;
  /**
   * Releases what the organization holds outside our systems, such as a billing customer and its
   * subscription. It runs before any row goes, so it can still read them, and a failure stops the
   * purge for a retry. It must be safe to run again.
   */
  releaseExternalAccounts: (organizationId: string, mode: "scheduled" | "explicit") => Promise<void>;
}) {
  /** A successful HTTP response may still leave active tracks. */
  async function release(media: MeetingRelease) {
    const { sfu, ice } = deps;
    const results = await Promise.allSettled([
      ...media.turnUsernames.map((username) => ice.revoke(username)),
      ...media.providerSessionIds.map(async (id) => {
        const result = await cleanupSfuConnection(sfu, id, [], true, false);
        if (!result.sessionGone) throw new Error("Incomplete media release.");
        await endMeetingUsageSessions(deps.db, [id]);
      }),
    ]);
    if (results.some((result) => result.status === "rejected"))
      throw new Error("Meeting media of the organization could not be released.");
  }

  /**
   * Deletes the organization's prefixes, then each listed key outside them with its preview. Keys
   * that stay are still storage candidates, so the hourly storage cleanup deletes them later.
   */
  async function removeObjects({ keys, prefixes }: OrganizationPurge["objects"]) {
    for (const prefix of prefixes) await deps.storage.removePrefix(prefix);
    const outside = keys.filter((key) => !prefixes.some((prefix) => key.startsWith(prefix)));
    const failed = new Set<string>();
    for (let start = 0; start < outside.length; start += batchSize) {
      const batch = outside.slice(start, start + batchSize);
      const removed = new Set(await deps.deletion.remove(batch));
      for (const key of batch) if (!removed.has(key)) failed.add(key);
    }
    const done = keys.filter((key) => prefixes.some((prefix) => key.startsWith(prefix)));
    for (let start = 0; start < done.length; start += batchSize)
      await deps.candidates.forgetCandidates(done.slice(start, start + batchSize));
    if (failed.size) throw new Error("Storage did not remove every object of the organization.");
  }

  return {
    /**
     * Throws while the organization's rows remain, so the caller can retry. Once they are gone it
     * resolves; `objectsRemoved` is false when objects stay for the storage cleanup.
     */
    async purge(organizationId: string, checkScheduledDeletion?: () => Promise<void>) {
      const analyticsRole = deps.meetingAnalyticsRole ?? null;
      await checkScheduledDeletion?.();
      const meetings = await endOrganizationMeetings(deps.db, organizationId, analyticsRole);
      const ended = meetings ? await deps.publish(meetings) : undefined;
      if (ended) {
        await release(ended);
        await checkScheduledDeletion?.();
        await deps.releaseExternalAccounts(
          organizationId,
          checkScheduledDeletion ? "scheduled" : "explicit",
        );
      }
      const purged = await purgeOrganization(deps.db, organizationId, {
        analyticsRole,
        releaseMedia: async (media) => {
          await release({
            providerSessionIds: media.providerSessionIds.filter(
              (id) => !ended?.providerSessionIds.includes(id),
            ),
            turnUsernames: media.turnUsernames.filter(
              (username) => !ended?.turnUsernames.includes(username),
            ),
          });
          // Last check before the independently committed delete batches. It cannot
          // fence payments or lease changes once those batches start.
          await checkScheduledDeletion?.();
        },
      });
      for (const committed of purged.committed) await deps.publish(committed);
      try {
        await removeObjects(purged.objects);
        return { objectsRemoved: true };
      } catch (error) {
        console.error(
          "Objects of a purged organization stay for the storage cleanup",
          error instanceof Error ? error.name : "Unknown error",
        );
        return { objectsRemoved: false };
      }
    },
  };
}
export type OrganizationPurgeService = ReturnType<typeof createOrganizationPurgeService>;
