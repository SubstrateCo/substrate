import { messagingLimits } from "@substrate/contracts/messaging/input";

export type ShareTarget = { organizationId: string; conversationId: string; body: string };
export type ShareReceipt = Omit<ShareTarget, "body"> & { id: string };
export type ShareDraft = {
  id: string;
  userId: string | null;
  body: string;
  expiresAt: number;
  submission: ShareTarget | null;
  receipt: ShareReceipt | null;
};

export interface ShareStorage {
  read(id: string): Promise<ShareDraft | undefined>;
  write(draft: ShareDraft): Promise<void>;
  remove(id: string): Promise<void>;
  list(): Promise<ShareDraft[]>;
}

type Exclusive = <T>(run: () => Promise<T>) => Promise<T>;
const lifetime = 60 * 60 * 1000;

/** The same lock covers the worker and all tabs, including an in-flight send and sign-out cleanup. */
export function createShareDraftStore(storage: ShareStorage, exclusive: Exclusive, now = Date.now) {
  async function prune() {
    for (const draft of await storage.list())
      if (draft.expiresAt <= now()) await storage.remove(draft.id);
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
    capture: (body: string) =>
      exclusive(async () => {
        validateBody(body);
        await prune();
        if ((await storage.list()).filter((draft) => !draft.receipt).length >= 8)
          throw new Error("Finish or cancel a pending share before sharing another item.");
        const draft: ShareDraft = {
          id: crypto.randomUUID(),
          userId: null,
          body,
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
      send: (input: ShareTarget & { requestId: string }) => Promise<{ id: string }>,
    ) =>
      exclusive(async () => {
        const draft = await owned(id, userId);
        if (draft.receipt) return draft.receipt;
        validateBody(target.body);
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
        const sent = await send({ ...target, requestId: draft.id });
        const receipt = {
          id: sent.id,
          organizationId: target.organizationId,
          conversationId: target.conversationId,
        };
        await storage.write({ ...draft, body: "", submission: null, receipt });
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

function validateBody(body: string) {
  if (!body.trim() || body.length > messagingLimits.body)
    throw new Error("Add a message of no more than 20,000 characters.");
}
