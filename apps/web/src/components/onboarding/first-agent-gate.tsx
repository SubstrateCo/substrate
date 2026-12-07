import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { FirstAgentOnboarding } from "./first-agent-onboarding";
import { useMeetingWindowRoute } from "@/components/meetings/window/use-meeting-window-route";
import { useWriteComposerDraft } from "@/components/messaging/composer/composer-draft-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import { agentLink, assistantLink, messageLink } from "@/lib/navigation/record-links";
import { needsFirstAgent } from "@/lib/onboarding/first-agent";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { externalAssistantsQueryOptions } from "@/queries/external-assistants/catalog";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";

const starterMessage = "Hi! Tell me what you can do for me.";

/**
 * Shows the first agent onboarding instead of the workspace while the member has neither an agent
 * nor an external assistant in it. Once it shows, it stays until the new agent's or assistant's
 * page opens, so the refreshed lists do not close it halfway through.
 */
export function FirstAgentGate({ children }: { children: ReactNode }) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const desktop = !!harnessBridge();
  // A meeting window shows only its meeting.
  const meetingWindow = useMeetingWindowRoute();
  const enabled = desktop && !meetingWindow;
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled });
  const assistants = useQuery({
    ...externalAssistantsQueryOptions(userId, organizationId),
    enabled,
  });
  const directMessage = useDirectMessage(organizationId);
  const writeDraft = useWriteComposerDraft(organizationId);
  const [onboarding, setOnboarding] = useState(false);
  const needed =
    !meetingWindow && needsFirstAgent(desktop, resourceState(catalog), resourceState(assistants));
  if (needed && !onboarding) setOnboarding(true);
  if (!needed && !onboarding) return children;
  return (
    <FirstAgentOnboarding
      onCreated={async (agentId) => {
        // The agent page offers to start the conversation again if this fails.
        const conversation = await directMessage
          .mutateAsync({ agentIds: [agentId] })
          .catch(() => undefined);
        if (conversation) writeDraft(conversation.id, starterMessage);
        try {
          await navigate(agentLink(organizationId, agentId));
        } finally {
          setOnboarding(false);
        }
      }}
      onAssistantDone={async (assistant, conversationId) => {
        try {
          await navigate(
            conversationId
              ? messageLink(organizationId, conversationId)
              : assistantLink(organizationId, assistant.id),
          );
        } finally {
          setOnboarding(false);
        }
      }}
    />
  );
}
