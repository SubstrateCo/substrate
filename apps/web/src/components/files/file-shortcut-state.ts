export const fileShortcutLimit = 5;
const storedLimit = 50;

/** Store only record IDs, newest first, without repeated visits. */
export function visitFile(ids: readonly string[], recordId: string) {
  return [recordId, ...ids.filter((id) => id !== recordId)].slice(0, storedLimit);
}

export function toggleFileStar(ids: readonly string[], recordId: string) {
  return ids.includes(recordId) ? ids.filter((id) => id !== recordId) : visitFile(ids, recordId);
}

/** No backfill requests for missing or inaccessible records. */
export function fileShortcutPage(ids: readonly string[], requestedPage = 0) {
  const unique = [...new Set(ids)];
  const pages = Math.ceil(unique.length / fileShortcutLimit);
  const page = Math.max(0, Math.min(requestedPage, Math.max(0, pages - 1)));
  return {
    ids: unique.slice(page * fileShortcutLimit, (page + 1) * fileShortcutLimit),
    page,
    pages,
  };
}
