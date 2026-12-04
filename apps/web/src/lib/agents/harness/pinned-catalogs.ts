import type { HarnessKind, HarnessModelCatalog } from "@substrate/contracts/harness-runtime";

export type PinnedCatalogs = Partial<Record<HarnessKind, HarnessModelCatalog>>;

const none: PinnedCatalogs = {};

/**
 * Holds the first catalog of each harness that the open picker shows, so a background refetch
 * does not move the list under the pointer. A catalog that arrives later fills its gap; closing
 * the picker lets go of all of them. Returns `pinned` itself when nothing changes.
 */
export function pinCatalogs(
  pinned: PinnedCatalogs,
  live: { harness: HarnessKind; catalog: HarnessModelCatalog | undefined }[],
  open: boolean,
): PinnedCatalogs {
  if (!open) return Object.keys(pinned).length ? none : pinned;
  const added = live.filter(({ harness, catalog }) => catalog && !pinned[harness]);
  if (!added.length) return pinned;
  return {
    ...pinned,
    ...Object.fromEntries(added.map(({ harness, catalog }) => [harness, catalog])),
  };
}
