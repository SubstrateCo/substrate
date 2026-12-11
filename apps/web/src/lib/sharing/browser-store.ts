import { messagingLimits } from "@substrate/contracts/messaging/input";

import { createShareDraftStore, type ShareStorage } from "./store";
import { z } from "zod";

const cacheName = "substrate-incoming-shares";
const target = z.object({
  organizationId: z.string().min(1),
  conversationId: z.uuid(),
});
const draftSchema = z.object({
  id: z.uuid(),
  userId: z.string().min(1).nullable(),
  body: z.string().max(messagingLimits.body),
  expiresAt: z.number(),
  submission: target.extend({ body: z.string().max(messagingLimits.body) }).nullable(),
  receipt: target.extend({ id: z.uuid() }).nullable(),
});

const key = (id: string) =>
  new URL(`/__incoming_shares__/${z.uuid().parse(id)}`, location.origin).href;

/** Separate from application assets and API data. No content is placed in navigation URLs. */
const storage: ShareStorage = {
  async read(id) {
    const cache = await caches.open(cacheName);
    const response = await cache.match(key(id));
    if (!response) return undefined;
    const parsed = draftSchema.safeParse(await response.json().catch(() => null));
    if (parsed.success) return parsed.data;
    await cache.delete(key(id));
    return undefined;
  },
  async write(draft) {
    const cache = await caches.open(cacheName);
    await cache.put(key(draft.id), Response.json(draftSchema.parse(draft)));
  },
  async remove(id) {
    const cache = await caches.open(cacheName);
    await cache.delete(key(id));
  },
  async list() {
    const cache = await caches.open(cacheName);
    const drafts = [];
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      const parsed = draftSchema.safeParse(await response?.json().catch(() => null));
      if (parsed.success) drafts.push(parsed.data);
      else await cache.delete(request);
    }
    return drafts;
  },
};

export const shareDrafts = createShareDraftStore(storage, (run) =>
  navigator.locks.request("substrate-incoming-shares", run),
);

export function canStageShares() {
  return "caches" in globalThis && "navigator" in globalThis && "locks" in navigator;
}

export async function clearIncomingShares() {
  if (canStageShares()) await shareDrafts.clear();
}
