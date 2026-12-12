import { createContext, useContext } from "react";

import type { createDraftStore } from "./draft-store";

/** The draft of a conversation's composer, or of one of its threads. */
export function composerDraftKey(
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  return `${organizationId}:${conversationId}:${threadId ?? "channel"}`;
}

/** Writes a conversation's draft, which its composer shows when it opens. */
export function useWriteComposerDraft(organizationId: string) {
  const drafts = useComposerDrafts();
  return (conversationId: string, body: string) =>
    drafts.set(composerDraftKey(organizationId, conversationId), body);
}

export const ComposerDrafts = createContext<ReturnType<typeof createDraftStore> | null>(null);

export function useComposerDrafts() {
  const drafts = useContext(ComposerDrafts);
  if (!drafts) throw new Error("Composer requires ComposerDraftProvider");
  return drafts;
}
