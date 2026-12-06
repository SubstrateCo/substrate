import { createContext, useContext } from "react";

import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";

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
  const drafts = useContext(ComposerDrafts);
  if (!drafts) throw new Error("useWriteComposerDraft requires ComposerDraftProvider");
  return (conversationId: string, body: string) =>
    drafts.set(composerDraftKey(organizationId, conversationId), body);
}

export const ComposerDrafts = createContext<{
  get: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  clear: (key: string, expected: string) => void;
  /** Calls `listener` when the draft of `key` changes; returns the unsubscribe. */
  subscribe: (key: string, listener: () => void) => () => void;
} | null>(null);
export const ComposerDraftReferences = createContext<Map<string, WorkspaceReference[]> | null>(
  null,
);
export const ComposerSendRequests = createContext<Map<string, { id: string; body: string }> | null>(
  null,
);
