export function cacheKey(...ids: (string | null | undefined)[]) {
  let key = "";
  for (const id of ids) key += id === null || id === undefined ? "-" : `${id.length}:${id}`;
  return key;
}
