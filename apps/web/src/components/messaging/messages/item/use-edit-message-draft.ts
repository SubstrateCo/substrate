import { referenceTokenPattern } from "@substrate/contracts/messaging/references";

import { useState } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { createDraftStore } from "@/components/messaging/composer/draft-store";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import {
  useMessageReferences,
  type MessageContextState,
} from "@/components/references/use-message-references";

const keyOf = (reference: { kind: string; id: string }) =>
  `${reference.kind}:${reference.id}`.toLowerCase();

export function useEditMessageDraft(body: string, context: MessageContextState) {
  const existing = useMessageReferences(context);
  const [drafts] = useState(() => {
    const store = createDraftStore();
    store.set("edit", body);
    return store;
  });
  const [original] = useState(
    () =>
      new Set(
        Array.from(body.matchAll(referenceTokenPattern), (match) =>
          `${match[1]}:${match[2]}`.toLowerCase(),
        ),
      ),
  );
  const denied = isAccessFailure(context.error);
  const pending = !denied && !context.data && (context.loading || !!context.error);
  const [state, setState] = useState(() => ({
    existing,
    denied,
    pending,
    references: new Map<string, WorkspaceReference[]>([["edit", existing]]),
  }));
  if (state.existing !== existing || state.denied !== denied || state.pending !== pending) {
    let references = state.references;
    if (!pending) {
      const selected = (references.get("edit") ?? []).filter(
        (reference) => !original.has(keyOf(reference)),
      );
      references = new Map([["edit", denied ? [] : [...selected, ...existing]]]);
    }
    setState({ existing, denied, pending, references });
  }
  return { drafts, references: state.references };
}
