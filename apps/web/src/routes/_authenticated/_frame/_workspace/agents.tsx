import { createFileRoute } from "@tanstack/react-router";

import { AgentsWorkspace } from "@/components/agent-work/app/agents-workspace-view";
import { agentSettingsPages, agentViews } from "@/lib/agent-work/agent-sections";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/agents")({
  component: AgentsRoute,
  validateSearch: z.object({
    agentId: z.uuid().optional(),
    assistantId: z.uuid().optional(),
    routineId: z.string().optional(),
    routineRevision: z.number().int().positive().optional(),
    routineDraft: z.string().optional(),
    turnId: z.uuid().optional(),
    itemId: z.uuid().optional(),
    attentionId: z
      .string()
      .regex(/^(request|turn|item|agent):[0-9a-f-]{36}$/i)
      .optional(),
    messageId: z.uuid().optional(),
    view: z.enum(agentViews).optional(),
    settings: z.enum(agentSettingsPages).optional(),
    section: z.enum(["routines", "needs-you", "marketplace"]).optional(),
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
    routineRevision,
    routineDraft,
    turnId,
    itemId,
    attentionId,
    messageId,
    view,
    settings,
    section,
  } = Route.useSearch();
  return (
    <AgentsWorkspace
      agentId={agentId}
      assistantId={assistantId}
      routineId={routineId}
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
