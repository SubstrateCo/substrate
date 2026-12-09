import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useState, type ReactNode } from "react";

import {
  ComposerDraftReferences,
  ComposerDrafts,
  ComposerSendRequests,
} from "./composer-draft-context";
import { createDraftStore } from "./draft-store";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { registerDraftSource } from "@/lib/navigation/unsaved-drafts";
import { subscribeDraftAccess } from "@/queries/messaging/draft-access";

export function ComposerDraftProvider({
  organizationId,
  children,
}: {
  organizationId: string | null;
  children: ReactNode;
}) {
  const client = useQueryClient();
  // A store, not state: a keystroke re-renders only its own composer, not this provider.
  const [drafts] = useState(createDraftStore);
  const [references] = useState(() => new Map<string, WorkspaceReference[]>());
  const [requests] = useState(() => new Map<string, { id: string; body: string }>());
  useEffect(() => registerDraftSource(drafts), [drafts]);
  useEffect(() => {
    if (!organizationId) return;
    return subscribeDraftAccess(client, organizationId, (accessible) => {
      for (const draftKey of references.keys()) {
        if (!accessible(draftKey)) references.delete(draftKey);
      }
      for (const draftKey of requests.keys()) {
        if (!accessible(draftKey)) requests.delete(draftKey);
      }
      drafts.keep(accessible);
    });
  }, [client, drafts, organizationId, references, requests]);
  return (
    <ComposerDrafts value={drafts}>
      <ComposerDraftReferences value={references}>
        <ComposerSendRequests value={requests}>{children}</ComposerSendRequests>
      </ComposerDraftReferences>
    </ComposerDrafts>
  );
}
