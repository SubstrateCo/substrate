import { createContext, useContext } from "react";

import type { createDraftStore } from "./draft-store";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";

export type DraftStoreApi = Pick<
  ReturnType<typeof createDraftStore>,
  "get" | "set" | "capture" | "clear" | "subscribe"
>;

export type ComposerDraftSessionValue = {
  drafts: DraftStoreApi;
  references: Map<string, WorkspaceReference[]>;
  focus: Map<string, number>;
  requests: Map<string, { id: string; body: string }>;
  restore: () => Promise<void>;
  persist: (key: string) => Promise<boolean>;
};

/** The draft of a conversation's composer, or of one of its threads. */
export function composerDraftKey(
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  return `${organizationId}:${conversationId}:${threadId ?? "channel"}`;
}

export const ComposerDraftSession = createContext<ComposerDraftSessionValue | null>(null);

// Retained for external consumers (`use-agent-action.ts`, `first-agent-gate.tsx`) and isolated tests.
export const ComposerDrafts = createContext<DraftStoreApi | null>(null);
export const ComposerDraftReferences = createContext<Map<string, WorkspaceReference[]> | null>(
  null,
);
export const ComposerDraftFocus = createContext<Map<string, number> | null>(null);
export const ComposerDraftRestoration = createContext<(() => Promise<void>) | null>(null);
export const ComposerSendRequests = createContext<Map<string, { id: string; body: string }> | null>(
  null,
);

/** Writes a conversation's draft, which its composer shows when it opens. */
export function useWriteComposerDraft(organizationId: string) {
  const session = useContext(ComposerDraftSession);
  const fallbackDrafts = useContext(ComposerDrafts);
  const drafts = session?.drafts ?? fallbackDrafts;
  if (!drafts) throw new Error("useWriteComposerDraft requires ComposerDraftProvider");
  return (conversationId: string, body: string) =>
    drafts.set(composerDraftKey(organizationId, conversationId), body);
}

export function useComposerDrafts() {
  const session = useContext(ComposerDraftSession);
  const fallbackDrafts = useContext(ComposerDrafts);
  const fallbackReferences = useContext(ComposerDraftReferences);
  const fallbackFocus = useContext(ComposerDraftFocus);
  const fallbackRequests = useContext(ComposerSendRequests);
  const drafts = fallbackDrafts ?? session?.drafts ?? null;
  const references = fallbackReferences ?? session?.references ?? null;
  const focus = fallbackFocus ?? session?.focus ?? null;
  const requests = fallbackRequests ?? session?.requests ?? null;
  return { drafts, references, focus, requests, persist: session?.persist ?? null };
}
