import { messagingLimits } from "@substrate/contracts/messaging/input";

import { validateShareFiles } from "./payload";

export type ShareTarget = { organizationId: string; conversationId: string; body: string };
type ShareReceipt = Omit<ShareTarget, "body"> & { id: string };
export type ShareDraft = {
  id: string;
  userId: string | null;
  body: string;
  files?: File[];
  uploaded?: string[];
  expiresAt: number;
  submission: ShareTarget | null;
  receipt: ShareReceipt | null;
};

export interface ShareStorage {
  read(id: string): Promise<ShareDraft | undefined>;
  write(draft: ShareDraft): Promise<void>;
  remove(id: string): Promise<void>;
  list(): Promise<Pick<ShareDraft, "id" | "expiresAt" | "receipt">[]>;
}

type Exclusive = <T>(run: () => Promise<T>) => Promise<T>;
const lifetime = 60 * 60 * 1000;

/** The same lock covers the worker and all tabs, including an in-flight send and sign-out cleanup. */
export function createShareDraftStore(storage: ShareStorage, exclusive: Exclusive, now = Date.now) {
  async function prune() {
    let pending = 0;
    for (const draft of await storage.list()) {
      if (draft.expiresAt <= now()) await storage.remove(draft.id);
      else if (!draft.receipt) pending++;
    }
    return pending;
  }

  async function owned(id: string, userId: string, allowUnclaimed = false) {
    const draft = await storage.read(id);
    const unavailable = !draft || draft.expiresAt <= now();
    const wrongAccount = draft && (draft.userId ? draft.userId !== userId : !allowUnclaimed);
    if (unavailable || wrongAccount)
      throw new Error(
        "This share is unavailable or has expired. Share it again from the source app.",
      );
    return draft;
  }

  return {
    capture: (body: string, files: File[] = []) =>
      exclusive(async () => {
        validateShareFiles(files);
        validateBody(body, files);
        if ((await prune()) >= 8)
          throw new Error("Finish or cancel a pending share before sharing another item.");
        const draft: ShareDraft = {
          id: crypto.randomUUID(),
          userId: null,
          body,
          files: files.length ? files : undefined,
          expiresAt: now() + lifetime,
          submission: null,
          receipt: null,
        };
        await storage.write(draft);
        return draft;
      }),
    claim: (id: string, userId: string) =>
      exclusive(async () => {
        await prune();
        const draft = await owned(id, userId, true);
        if (!draft.userId) {
          draft.userId = userId;
          await storage.write(draft);
        }
        return draft;
      }),
    saveBody: (id: string, userId: string, body: string) =>
      exclusive(async () => {
        const draft = await owned(id, userId);
        if (draft.submission || draft.receipt)
          throw new Error(
            "Retry the original message without changing its content or destination.",
          );
        if (body.length > messagingLimits.body) throw new Error("The message is too long.");
        draft.body = body;
        await storage.write(draft);
      }),
    deliver: (
      id: string,
      userId: string,
      target: ShareTarget,
      send: (
        input: ShareTarget & { requestId: string; attachmentFileIds?: string[] },
      ) => Promise<{ id: string }>,
      upload?: (file: File) => Promise<string>,
    ) =>
      exclusive(async () => {
        const draft = await owned(id, userId);
        if (draft.receipt) return draft.receipt;
        validateBody(target.body, draft.files);
        if (
          draft.submission &&
          (draft.submission.organizationId !== target.organizationId ||
            draft.submission.conversationId !== target.conversationId ||
            draft.submission.body !== target.body)
        )
          throw new Error(
            "Retry the original message without changing its content or destination.",
          );
        // Persist before the request: a lost response must retry the same body, target and request ID.
        draft.body = target.body;
        draft.submission = { ...target };
        await storage.write(draft);
        if (draft.files?.length) {
          if (!upload) throw new Error("File upload unavailable.");
          draft.uploaded ??= [];
          for (const file of draft.files.slice(draft.uploaded.length)) {
            draft.uploaded.push(await upload(file));
            await storage.write(draft);
          }
        }
        const sent = await send({
          ...target,
          requestId: draft.id,
          ...(draft.uploaded && { attachmentFileIds: draft.uploaded }),
        });
        const receipt = {
          id: sent.id,
          organizationId: target.organizationId,
          conversationId: target.conversationId,
        };
        await storage.write({
          ...draft,
          body: "",
          files: undefined,
          uploaded: undefined,
          submission: null,
          receipt,
        });
        return receipt;
      }),
    discard: (id: string, userId: string) =>
      exclusive(async () => {
        await owned(id, userId);
        await storage.remove(id);
      }),
    prune: () => exclusive(prune),
    clear: () =>
      exclusive(async () => {
        for (const draft of await storage.list()) await storage.remove(draft.id);
      }),
  };
}

function validateBody(body: string, files?: File[]) {
  if ((!body.trim() && !files?.length) || body.length > messagingLimits.body)
    throw new Error("Add a message of no more than 20,000 characters.");
}
