/** Chromium can reuse a negotiated RID id for a new video sender's default extension. */
export function normalizeOfferExtensions(sdp: string, negotiated = "") {
  const extension = /^a=extmap:(\d+)(\/\S+)? (\S+)(.*)$/gm;
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const match of negotiated.matchAll(extension)) {
    ids.set(match[3]!, match[1]!);
    used.add(match[1]!);
  }
  let assigned: Set<string> | undefined;
  let available = 0;
  for (const match of sdp.matchAll(extension)) {
    const [, id, , uri] = match;
    if (ids.has(uri!)) continue;
    assigned ??= new Set(ids.values());
    let next = id!;
    if (assigned.has(next)) {
      // Only a collision needs to reserve IDs from the rest of the offer.
      if (!available) {
        for (const entry of sdp.matchAll(extension)) used.add(entry[1]!);
        available = 1;
      }
      while (used.has(String(available))) available++;
      next = String(available++);
    }
    ids.set(uri!, next);
    assigned.add(next);
  }
  return sdp.replace(
    extension,
    (_line, _id, direction = "", uri, attributes) =>
      `a=extmap:${ids.get(uri)}${direction} ${uri}${attributes}`,
  );
}
