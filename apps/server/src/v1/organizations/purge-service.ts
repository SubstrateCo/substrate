import { previewObjectKey } from "@substrate/database/storage";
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
  publish: CommittedPublisher;
  storage: Pick<ObjectStorage, "removeMany" | "removePrefix">;
  candidates: { forgetCandidates(objectKeys: string[]): Promise<void> };
  sfu?: MeetingSfu;
  ice?: MeetingIce;
  /**
   * Releases what the organization holds outside our systems, such as a billing customer and its
   * subscription. It runs before any row goes, so it can still read them, and a failure stops the
   * purge for a retry. It must be safe to run again.
   */
  releaseExternalAccounts?: (organizationId: string) => Promise<void>;
}) {
  /** Releases relay credentials and media sessions. Returns how many could not be released. */
  async function release(media: MeetingRelease) {
    const { sfu, ice } = deps;
    const results = await Promise.allSettled([
      ...(ice?.revoke ? media.turnUsernames.map((username) => ice.revoke!(username)) : []),
      // A retired session closes every track it still has; a session already gone counts.
      ...(sfu
        ? media.providerSessionIds.map(async (id) => {
            const result = await cleanupSfuConnection(sfu, id, [], true, false);
            if (result.sessionGone) await endMeetingUsageSessions(deps.db, [id]);
            return result;
          })
        : []),
    ]);
    return results.filter((result) => result.status === "rejected").length;
  }

  /**
   * Deletes the organization's prefixes, then each listed key outside them with its preview. Keys
   * that stay are still storage candidates, so the hourly storage cleanup deletes them later.
   */
  async function removeObjects({ keys, prefixes }: OrganizationPurge["objects"]) {
    for (const prefix of prefixes) await deps.storage.removePrefix(prefix);
    const outside = keys.filter((key) => !prefixes.some((prefix) => key.startsWith(prefix)));
    const removed = new Set<string>();
    for (let start = 0; start < outside.length; start += batchSize)
      for (const key of await deps.storage.removeMany(
        outside.slice(start, start + batchSize).flatMap((key) => [key, previewObjectKey(key)]),
      ))
        removed.add(key);
    const failed = new Set(
      outside.filter((key) => !removed.has(key) || !removed.has(previewObjectKey(key))),
    );
    const done = keys.filter((key) => !failed.has(key));
    for (let start = 0; start < done.length; start += batchSize)
      await deps.candidates.forgetCandidates(done.slice(start, start + batchSize));
    if (failed.size) throw new Error("Storage did not remove every object of the organization.");
  }

  return {
    /**
     * Throws while the organization's rows remain, so the caller can retry. Once they are gone it
     * resolves; `objectsRemoved` is false when objects stay for the storage cleanup.
     */
    async purge(organizationId: string) {
      // Release media while the rows that name it still exist: a failure keeps them for a retry.
      const ended = await deps.publish(await endOrganizationMeetings(deps.db, organizationId));
      if (await release(ended))
        throw new Error("Meeting media of the organization could not be released.");
      await deps.releaseExternalAccounts?.(organizationId);
      const purged = await purgeOrganization(deps.db, organizationId);
      for (const committed of purged.committed) await deps.publish(committed);
      // Calls joined after the meetings ended. Their rows are gone, so this is the only release.
      const late = await release({
        providerSessionIds: purged.media.providerSessionIds.filter(
          (id) => !ended.providerSessionIds.includes(id),
        ),
        turnUsernames: purged.media.turnUsernames.filter(
          (username) => !ended.turnUsernames.includes(username),
        ),
      });
      if (late) console.error("Meeting media of a purged organization could not be released");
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
