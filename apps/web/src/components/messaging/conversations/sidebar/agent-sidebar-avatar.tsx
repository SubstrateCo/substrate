import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import { WorkIndicator } from "@/components/agent-work/work-indicator";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentStatus } from "@/lib/agent-work/status";
import { agentStatusOptions } from "@/queries/agent-work/server";

export function AgentSidebarAvatar({
  agentId,
  avatar,
  name,
}: {
  agentId: string | null;
  avatar: AgentAvatarCode | null;
  name: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const statuses = useQuery(agentStatusOptions(userId, organizationId));
  const status = statuses.data?.find((entry) => entry.userAgentId === agentId);
  const working = status && agentStatus(status).tone === "working";
  return (
    <span className="relative -mx-0.5 inline-flex shrink-0">
      <ActorAvatar actor={{ kind: "agent", name, avatar }} size="xs" />
      {working && <WorkIndicator tone="working" compact />}
    </span>
  );
}
