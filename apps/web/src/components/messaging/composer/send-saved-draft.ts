import type { SavedDraft } from "@/lib/saved-drafts";

export async function sendSavedDraft({
  draftKey,
  body,
  replyToMessageId,
  attachmentFileIds,
  requests,
  persist,
  send,
  onSuccess,
}: {
  draftKey: string;
  body: string;
  replyToMessageId?: string;
  attachmentFileIds: string[];
  requests: Map<string, NonNullable<SavedDraft["request"]>>;
  persist: (key: string) => Promise<boolean>;
  send: (input: {
    body: string;
    replyToMessageId?: string;
    attachmentFileIds: string[];
    requestId: string;
  }) => Promise<void>;
  onSuccess: () => void;
}) {
  const fingerprint = JSON.stringify(
    replyToMessageId ? [body, attachmentFileIds, replyToMessageId] : [body, attachmentFileIds],
  );
  let request = requests.get(draftKey);
  if (!request || request.body !== fingerprint) {
    request = { id: crypto.randomUUID(), body: fingerprint };
    requests.set(draftKey, request);
  }
  const requestId = request.id;
  if (!(await persist(draftKey)) || requests.get(draftKey)?.id !== requestId) return;
  await send({ body, replyToMessageId, attachmentFileIds, requestId });
  // A detached provider must not erase a newer provider's durable draft.
  if (!(await persist(draftKey)) || requests.get(draftKey)?.id !== requestId) return;
  onSuccess();
  requests.delete(draftKey);
}
