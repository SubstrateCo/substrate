import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { useNewAgentWizard } from "@/components/agents/create/new-agent-wizard";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { useMeetingWindowRoute } from "@/components/meetings/window/use-meeting-window-route";
import { useWriteComposerDraft } from "@/components/messaging/composer/composer-draft-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import { agentLink } from "@/lib/navigation/record-links";
import { needsFirstAgent } from "@/lib/onboarding/first-agent";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { Bot } from "lucide-react";

const starterMessage = "Hi! Tell me what you can do for me.";
const emptyCatalog = { agents: [] } as const;
const populatedCatalog = { agents: [true] } as const;

/**
 * Shows the first agent onboarding instead of the workspace while the member has no agent in it.
 * Once it shows, it stays until the new agent's page opens, so the refreshed catalog does not
 * close it halfway through.
 */
export function FirstAgentGate({ children }: { children: ReactNode }) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const desktop = !!harnessBridge();
  // A meeting window shows only its meeting.
  const meetingWindow = useMeetingWindowRoute();
  const catalog = useQuery({
    ...agentCatalogQueryOptions(userId),
    enabled: desktop && !meetingWindow,
    select: (data) => (data.agents.length === 0 ? emptyCatalog : populatedCatalog),
  });
  const directMessage = useDirectMessage(organizationId);
  const writeDraft = useWriteComposerDraft(organizationId);
  const [onboarding, setOnboarding] = useState(false);
  const needed = !meetingWindow && needsFirstAgent(desktop, resourceState(catalog));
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
    />
  );
}

function FirstAgentOnboarding({ onCreated }: { onCreated: (id: string) => void | Promise<void> }) {
  const wizard = useNewAgentWizard(onCreated);
  return (
    <PageBody width="reading">
      <form {...wizard.formProps} className="mx-auto grid w-full max-w-2xl gap-6">
        <div className="grid justify-items-start gap-5">
          <span className="grid size-11 place-items-center rounded-lg bg-muted text-foreground">
            <Bot aria-hidden="true" className="size-5" />
          </span>
          <PageHeader
            bordered={false}
            title="Set up your first agent"
            description="An agent works for you in Substrate. It answers your messages, helps in conversations you add it to, and runs routines on a schedule. Anything beyond a reply waits for your approval."
          />
        </div>
        {wizard.stepList}
        <p className="text-sm text-muted-foreground">{wizard.description}</p>
        <div className="grid min-w-0 gap-4">{wizard.fields}</div>
        <div className="flex items-center justify-between gap-2">
          <div>{wizard.back}</div>
          {wizard.submit}
        </div>
      </form>
    </PageBody>
  );
}
