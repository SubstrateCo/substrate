import { useOpenWorkLink } from "./use-open-link";
import type { AgentWorkEnv } from "@/components/agent-work/env";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";

const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value) search.set(name, value);
  return search.size ? `?${search}` : "";
};

/** The Agents app's routes, pushed onto the Agents tab. */
export const agentsHref = {
  agent: (agentId: string, target: { turnId?: string; view?: string; itemId?: string } = {}) =>
    `/agents/${agentId}${query(target)}`,
  settings: (agentId: string, page: string) => `/agents/${agentId}/settings/${page}`,
  /** From a conversation, the agent is "any" and the conversation's requests show. */
  transcript: (agentId: string, turnId: string, conversationId?: string) =>
    `/agents/${agentId}/transcript/${turnId}${query({ conversationId })}`,
  needsYou: (attentionId?: string) =>
    attentionId ? `/agents/needs-you/${encodeURIComponent(attentionId)}` : "/agents/needs-you",
  routines: () => "/agents/routines",
  newAgent: () => "/agents/new",
};

/** The environment of agent-work views on a workspace screen. */
export function useAgentWorkEnv(): AgentWorkEnv {
  const { userId, organizationId } = useWorkspace();
  const openLink = useOpenWorkLink();
  return {
    scope: { userId, organizationId },
    openLink,
    openAgent: (agentId, target) => router.push(asHref(agentsHref.agent(agentId, target))),
    openAgentSettings: (agentId, page) => router.push(asHref(agentsHref.settings(agentId, page))),
    openNeedsYou: (attentionId) => router.push(asHref(agentsHref.needsYou(attentionId))),
  };
}
