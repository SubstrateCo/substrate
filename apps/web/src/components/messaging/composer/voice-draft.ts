import type { DraftStoreApi } from "./composer-draft-context";

export function captureVoiceDraft(drafts: DraftStoreApi, key: string) {
  const sent = drafts.capture(key);
  return {
    body: sent.text?.trim() ?? "",
    onSuccess: () => {
      drafts.clear(key, sent);
    },
  };
}
