/** Chromium can reuse a negotiated RID id for a new video sender's default extension. */
export function normalizeOfferExtensions(sdp: string, negotiated = "") {
  const extension = /^a=extmap:(\d+)(\/\S+)? (\S+)(.*)$/gm;
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const match of negotiated.matchAll(extension)) {
    ids.set(match[3]!, match[1]!);
    used.add(match[1]!);
  }
  // Reserve every offered id before allocating one for a collision.
  for (const match of sdp.matchAll(extension)) used.add(match[1]!);
  for (const match of sdp.matchAll(extension)) {
    const [, id, , uri] = match;
    if (ids.has(uri!)) continue;
    if ([...ids.values()].includes(id!)) {
      let available = 1;
      while (used.has(String(available))) available++;
      ids.set(uri!, String(available));
      used.add(String(available));
    } else ids.set(uri!, id!);
  }
  return sdp.replace(
    extension,
    (_line, _id, direction = "", uri, attributes) =>
      `a=extmap:${ids.get(uri)}${direction} ${uri}${attributes}`,
  );
}
