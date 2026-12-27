export function lastViewed(lastId: string | undefined, visibleIds: string[]) {
  return lastId && visibleIds.includes(lastId) ? lastId : visibleIds[0];
}
