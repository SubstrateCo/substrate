import { marketplaceTemplateIds } from "@substrate/contracts/agents/marketplace";

import { createFileRoute } from "@tanstack/react-router";

import { AgentsWorkspace } from "@/components/agent-work/app/agents-workspace-view";
import { agentSections, agentSettingsPages, agentViews } from "@/lib/agent-work/agent-sections";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/agents")({
  component: AgentsRoute,
  validateSearch: z.object({
    agentId: z.uuid().optional(),
    assistantId: z.uuid().optional(),
    routineId: z.string().optional(),
    subscriptionId: z.uuid().optional(),
    routineRevision: z.number().int().positive().optional(),
    routineDraft: z.string().optional(),
    turnId: z.uuid().optional(),
    itemId: z.uuid().optional(),
    attentionId: z
      .string()
      .regex(/^(request|turn|item|agent|collaboration):[0-9a-f-]{36}$/i)
      .optional(),
    messageId: z.uuid().optional(),
    view: z.enum(agentViews).optional(),
    settings: z.enum(agentSettingsPages).optional(),
    section: z.enum(agentSections).optional(),
    templateId: z.enum(marketplaceTemplateIds).optional(),
    agentFilter: z.uuid().optional(),
    query: z.string().optional(),
    dateRange: z.enum(["today", "7d", "30d"]).optional(),
    page: z.number().int().positive().optional(),
  }),
});

function AgentsRoute() {
  const {
    agentId,
    assistantId,
    routineId,
    subscriptionId,
    routineRevision,
    routineDraft,
    turnId,
    itemId,
    attentionId,
    messageId,
    view,
    settings,
    section,
  } = Route.useSearch({
    select: (search) => ({
      agentId: search.agentId,
      assistantId: search.assistantId,
      routineId: search.routineId,
      subscriptionId: search.subscriptionId,
      routineRevision: search.routineRevision,
      routineDraft: search.routineDraft,
      turnId: search.turnId,
      itemId: search.itemId,
      attentionId: search.attentionId,
      messageId: search.messageId,
      view: search.view,
      settings: search.settings,
      section: search.section,
    }),
  });
  return (
    <AgentsWorkspace
      agentId={agentId}
      assistantId={assistantId}
      routineId={routineId}
      subscriptionId={subscriptionId}
      routineRevision={routineRevision}
      routineDraft={routineDraft}
      turnId={turnId}
      itemId={itemId}
      attentionId={attentionId}
      messageId={messageId}
      view={view ?? "messages"}
      settings={settings}
      section={section}
    />
  );
}
