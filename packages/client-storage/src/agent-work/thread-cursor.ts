import { z } from "zod";

const cursor = z.object({ through: z.string().nullable(), ids: z.array(z.string()) });

// Older sessions recorded only a timestamp. Keep that boundary, then track exact
// deliveries: steering can insert a later message before earlier context is read.
function decode(value: string | null): z.infer<typeof cursor> {
  return value?.startsWith("{") ? cursor.parse(JSON.parse(value)) : { through: value, ids: [] };
}

export function unseenThreadMessage(value: string | null) {
  const { through, ids } = decode(value);
  const seen = new Set(ids);
  const since = through ? Date.parse(through) : -Infinity;
  return (message: { id: string; createdAt: string }) =>
    !seen.has(message.id) && Date.parse(message.createdAt) > since;
}

export function advanceThreadHistory(value: string | null, delivered: string[] | string) {
  const { through, ids } = decode(value);
  if (!Array.isArray(delivered)) {
    if (through && Date.parse(delivered) <= Date.parse(through)) return value;
    return ids.length ? JSON.stringify({ through: delivered, ids }) : delivered;
  }
  // Keep twice the host's bounded history window to allow overlapping reads.
  const recent = [...new Set([...ids, ...delivered])].slice(-200);
  return JSON.stringify({ through, ids: recent });
}
