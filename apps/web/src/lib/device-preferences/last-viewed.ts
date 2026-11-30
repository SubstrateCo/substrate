/**
 * Picks the record to open when the URL names none: the one last viewed, if it is still in
 * the list the person can see, else the first.
 */
export function lastViewed(lastId: string | undefined, visibleIds: string[]) {
  return lastId && visibleIds.includes(lastId) ? lastId : visibleIds[0];
}
