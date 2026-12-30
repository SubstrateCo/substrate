import { useQuery } from "@tanstack/react-query";
import { CatchBoundary, useNavigate } from "@tanstack/react-router";

import { Suspense, useState, type ReactNode } from "react";

import { ErrorScreen } from "@/components/feedback/states/error-screen";
import { PageLoading } from "@/components/feedback/states/page-loading";
import { useWriteComposerDraft } from "@/components/messaging/composer/composer-draft-context";
import { LazyFirstAgentOnboarding } from "@/components/workspace/lazy-surfaces";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import {
  agentLink,
  assistantLink,
  messageLink,
  type RecordLink,
} from "@/lib/navigation/record-links";
import { leaveDocument } from "@/lib/navigation/unsaved-drafts";
import { needsFirstAgent } from "@/lib/onboarding/first-agent";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";

const starterMessage = "Hi! Tell me what you can do for me.";
const emptyCatalog = { agents: [] } as const;
const populatedCatalog = { agents: [true] } as const;

/**
 * Shows the first agent onboarding instead of the workspace while the member has no agent of
 * either kind in it. Once it shows, it stays until the new agent's or assistant's page opens, so
 * the refreshed list does not close it halfway through.
 */
export function FirstAgentGate({ children }: { children: ReactNode }) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const desktop = !!harnessBridge();
  const catalog = useQuery({
    ...agentCatalogQueryOptions(userId),
    enabled: desktop,
    select: (data) => (data.agents.length === 0 ? emptyCatalog : populatedCatalog),
  });
  const directMessage = useDirectMessage(organizationId);
  const writeDraft = useWriteComposerDraft(organizationId);
  const [onboarding, setOnboarding] = useState(false);
  const needed = needsFirstAgent(desktop, resourceState(catalog));
  if (needed && !onboarding) setOnboarding(true);
  if (!needed && !onboarding) return children;
  const finish = (link: RecordLink) => navigate(link).finally(() => setOnboarding(false));
  return (
    <CatchBoundary getResetKey={() => organizationId} errorComponent={OnboardingError}>
      <Suspense fallback={<PageLoading />}>
        <LazyFirstAgentOnboarding
          onCreated={async (agentId) => {
            // The agent page offers to start the conversation again if this fails.
            const conversation = await directMessage
              .mutateAsync({ agentIds: [agentId] })
              .catch(() => undefined);
            if (conversation) writeDraft(conversation.id, starterMessage);
            return finish(agentLink(organizationId, agentId));
          }}
          onAssistantDone={(assistant, conversationId) =>
            finish(
              conversationId
                ? messageLink(organizationId, conversationId)
                : assistantLink(organizationId, assistant.id),
            )
          }
        />
      </Suspense>
    </CatchBoundary>
  );
}

function OnboardingError() {
  return <ErrorScreen onRetry={() => void leaveDocument(null)} />;
}
