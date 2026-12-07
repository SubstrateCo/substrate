import type { MeetingSnapshot } from "@substrate/contracts/meetings";
import { supersedesMeetingSnapshot } from "@substrate/contracts/meetings/snapshot-order";

import { replaceEqualDeep, type QueryClient, type QueryKey } from "@tanstack/react-query";

/** Structural sharing for the meeting query that also keeps an older snapshot out. */
export function shareMeetingSnapshot(
  current: MeetingSnapshot | undefined,
  incoming: MeetingSnapshot,
) {
  return supersedesMeetingSnapshot(current, incoming)
    ? replaceEqualDeep(current, incoming)
    : current;
}

/** Writes a snapshot unless the cache already holds a newer one of the same call. */
export function writeMeetingSnapshot(
  client: QueryClient,
  queryKey: QueryKey,
  snapshot: MeetingSnapshot,
) {
  client.setQueryData<MeetingSnapshot>(queryKey, (current) =>
    supersedesMeetingSnapshot(current, snapshot) ? snapshot : undefined,
  );
}
