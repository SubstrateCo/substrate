import { attachmentFileIds, MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";
import { messagingLimits } from "@substrate/contracts/messaging/input";

import { validateShareFiles } from "./payload";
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
  fileCount: z.number().int().positive().max(MAX_ATTACHMENTS).optional(),
  uploaded: attachmentFileIds.optional(),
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
    if (parsed.success) {
      const { fileCount, ...draft } = parsed.data;
      if (!fileCount) return draft;
      const response = await cache.match(`${key(id)}/files`);
      const form = await response?.formData();
      const files = z.array(z.file()).safeParse(form?.getAll("files")).data;
      if (!files || files.length !== fileCount)
        throw new Error("Shared files unavailable. Please share again.");
      validateShareFiles(files);
      return { ...draft, files };
    }
    await cache.delete(key(id));
    return undefined;
  },
  async write(draft) {
    const cache = await caches.open(cacheName);
    // Files are immutable. Caption edits and upload checkpoints only rewrite metadata.
    const url = key(draft.id);
    const filesURL = `${url}/files`;
    const metadata = draftSchema.parse({ ...draft, fileCount: draft.files?.length });
    if (draft.files && !(await cache.match(filesURL))) {
      const form = new FormData();
      for (const file of draft.files) form.append("files", file);
      await cache.put(filesURL, new Response(form));
    }
    await cache.put(url, Response.json(metadata));
    if (draft.receipt) await cache.delete(filesURL);
  },
  async remove(id) {
    const cache = await caches.open(cacheName);
    await cache.delete(key(id));
    await cache.delete(`${key(id)}/files`);
  },
  async clear() {
    await caches.delete(cacheName);
  },
  async list() {
    const cache = await caches.open(cacheName);
    const drafts = [];
    const requests = await cache.keys();
    for (const request of requests) {
      if (request.url.endsWith("/files")) continue;
      const response = await cache.match(request);
      const parsed = draftSchema.safeParse(await response?.json().catch(() => null));
      if (parsed.success) drafts.push(parsed.data);
      else await cache.delete(request);
    }
    // Collect interrupted captures and completed shares even after worker termination.
    const retained = new Set(
      drafts.flatMap((draft) => (draft.fileCount ? [`${key(draft.id)}/files`] : [])),
    );
    for (const request of requests)
      if (request.url.endsWith("/files") && !retained.has(request.url)) await cache.delete(request);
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
