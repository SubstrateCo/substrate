import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useState, type ReactNode } from "react";

import { ComposerDrafts } from "./composer-draft-context";
import { createDraftStore } from "./draft-store";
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
  const [drafts] = useState(createDraftStore);
  useEffect(() => registerDraftSource(drafts), [drafts]);
  useEffect(() => {
    if (!organizationId) return;
    return subscribeDraftAccess(client, organizationId, drafts.keep);
  }, [client, drafts, organizationId]);
  return <ComposerDrafts value={drafts}>{children}</ComposerDrafts>;
}
