import { realtimeKeys } from "@substrate/contracts/realtime";

import type { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { refreshLimitWarnings } from "../../agent-work/owner/execution-limits";
import { cancelAgentRequests } from "../../agent-work/requests/decisions";
import { endAgentTurns, endDeletedAgentWork } from "../../agent-work/turns/stop";
import type { ApplicationEventBus } from "../../events";
import { endExternalConnection } from "../../external-assistants/identity/repository";
import { endAgentParticipations } from "../../messaging/conversations/agent-memberships";
import { deleteAgentDirectMessages } from "../../messaging/conversations/direct-messages/agent-dms";

type Agent = Pick<
  typeof userAgents.$inferSelect,
  "id" | "userId" | "organizationId" | "kind" | "enabled"
>;
export type AgentEvents = {
  "agent.updated": {
    db: DatabaseExecutor;
    before: { enabled: boolean };
    after: Agent;
    enabledSupplied: boolean;
    limitsChanged: boolean;
  };
  "agent.deleted": { db: DatabaseExecutor; agent: Agent };
};

export function registerAgentListeners(bus: ApplicationEventBus) {
  bus.on("agent.updated", handleAgentUpdate);
  bus.on("agent.deleted", stopDeletedAgent);
  bus.on("agent.deleted", removeAgentAccess);
}

async function handleAgentUpdate({
  db,
  before,
  after,
  enabledSupplied,
  limitsChanged,
}: AgentEvents["agent.updated"]) {
  if (limitsChanged) {
    effectsFor(db).hint({
      audience: realtimeKeys.user(after.userId),
      domain: "agent-work",
      workOrganizationId: after.organizationId,
    });
    await refreshLimitWarnings(db, after.id);
  }
  if (before.enabled !== after.enabled)
    effectsFor(db).track({
      event: after.enabled ? "agent_enabled" : "agent_disabled",
      id: crypto.randomUUID(),
      timestamp: new Date(),
      userId: after.userId,
      organizationId: after.organizationId,
      properties: { agent_id: after.id },
    });
  if (!enabledSupplied || after.kind === "external") return;
  if (after.enabled) effectsFor(db).routinesChanged();
  else await endAgentTurns(db, after.id);
}

async function stopDeletedAgent({ db, agent }: AgentEvents["agent.deleted"]) {
  await endDeletedAgentWork(db, agent.id);
  await cancelAgentRequests(db, {
    userAgentId: agent.id,
    userId: agent.userId,
    organizationId: agent.organizationId,
  });
}

async function removeAgentAccess({ db, agent }: AgentEvents["agent.deleted"]) {
  await deleteAgentDirectMessages(db, agent.userId, agent.id);
  await endAgentParticipations(db, agent.id);
  if (agent.kind === "external") await endExternalConnection(db, agent);
}
