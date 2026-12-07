import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { FirstAgentOnboarding } from "./first-agent-onboarding";
import { useMeetingWindowRoute } from "@/components/meetings/window/use-meeting-window-route";
import { useWriteComposerDraft } from "@/components/messaging/composer/composer-draft-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import { agentLink } from "@/lib/navigation/record-links";
import { needsFirstAgent } from "@/lib/onboarding/first-agent";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";

const starterMessage = "Hi! Tell me what you can do for me.";

/**
 * Shows the first agent onboarding instead of the workspace while the member has no agent in it.
 * The marketplace remains reachable so a blueprint can be the member's first agent. Manual
 * setup stays open until its completion navigation, even when the catalog refreshes first.
 */
export function FirstAgentGate({ children }: { children: ReactNode }) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const marketplace = useLocation({
    select: (location) =>
      location.pathname === "/agents" && location.search.section === "marketplace",
  });
  const desktop = !!harnessBridge();
  // A meeting window shows only its meeting.
  const meetingWindow = useMeetingWindowRoute();
  const catalog = useQuery({
    ...agentCatalogQueryOptions(userId),
    enabled: desktop && !meetingWindow,
  });
  const directMessage = useDirectMessage(organizationId);
  const writeDraft = useWriteComposerDraft(organizationId);
  const [onboarding, setOnboarding] = useState(false);
  const needed = !meetingWindow && !marketplace && needsFirstAgent(desktop, resourceState(catalog));
  // Leaving manual setup for a blueprint must not reopen the wizard after that agent is added.
  if (marketplace && onboarding) setOnboarding(false);
  if (needed && !onboarding) setOnboarding(true);
  if (marketplace || (!needed && !onboarding)) return children;
  return (
    <FirstAgentOnboarding
      onBrowseMarketplace={() =>
        void navigate(agentLink(organizationId, undefined, { section: "marketplace" }))
      }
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
    />
  );
}
