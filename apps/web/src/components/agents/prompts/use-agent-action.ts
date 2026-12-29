import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useContext, useEffect, useRef } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import {
  ComposerDrafts,
  ComposerDraftReferences,
  ComposerDraftFocus,
  ComposerDraftRestoration,
  composerDraftKey,
} from "@/components/messaging/composer/composer-draft-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  appendActionPrompt,
  ActionPromptError,
  resolvePromptAgent,
  type ActionPrompt,
} from "@/lib/agents/action-prompt";
import { messageLink } from "@/lib/navigation/record-links";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { toast } from "sonner";

/** Opens an unsent request in the specified agent's DM or uses the default when unspecified. */
export function useAgentAction() {
  const { userId, organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const navigate = useNavigate();
  const direct = useDirectMessage(organizationId);
  const drafts = useContext(ComposerDrafts);
  const references = useContext(ComposerDraftReferences);
  const focus = useContext(ComposerDraftFocus);
  const restoreDrafts = useContext(ComposerDraftRestoration);
  const opening = useRef(false);
  const active = useRef<{ userId: string; organizationId: string } | null>(null);
  useEffect(() => {
    active.current = { userId, organizationId };
    return () => {
      active.current = null;
    };
  }, [organizationId, userId]);
  return (prompt: ActionPrompt, fallback?: () => void) => {
    if (opening.current) return;
    const scope = active.current;
    const stillHere = () => scope !== null && active.current === scope;
    opening.current = true;
    void (async () => {
      if (!drafts || !references || !focus) throw new Error("The message composer is unavailable.");
      // A default changed on another device must apply before this draft is routed.
      const catalog = await client.query({ ...agentCatalogQueryOptions(userId), staleTime: 0 });
      if (!stillHere()) return;
      const agent = resolvePromptAgent(catalog.agents, prompt);
      const conversation = await direct.mutateAsync({ agentIds: [agent.id] });
      // A cold start may still be restoring this DM's older unsent draft.
      await restoreDrafts?.();
      if (!stillHere()) return;
      const key = composerDraftKey(organizationId, conversation.id);
      const next = appendActionPrompt(drafts.get(key) ?? "", references.get(key) ?? [], prompt);
      references.set(key, next.references);
      focus.set(key, next.body.length);
      drafts.set(key, next.body);
      await navigate(messageLink(organizationId, conversation.id));
    })()
      .catch((error: Error) => {
        if (!stillHere()) return;
        toast.error(
          error instanceof ActionPromptError
            ? error.userMessage
            : actionErrorMessage(error, "Couldn’t open your agent’s DM."),
        );
        fallback?.();
      })
      .finally(() => {
        opening.current = false;
      });
  };
}
