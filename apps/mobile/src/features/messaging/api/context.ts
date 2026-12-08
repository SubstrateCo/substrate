import type { AgentAvatarChange } from "@substrate/contracts/agents";
import { readResult } from "@substrate/contracts/http-result";

import type { Json } from "./conversations";
import { api } from "@/api/client";

const init = (signal?: AbortSignal) => ({ init: { signal } });

export type SearchInput = Json<typeof api.context.search.$post>;

export const getMessagePage = (
  json: { organizationId: string; messageIds: string[] },
  signal?: AbortSignal,
) => readResult(api.context["message-page"].$post({ json }, init(signal)));
export const searchContext = (json: SearchInput, signal?: AbortSignal) =>
  readResult(api.context.search.$post({ json }, init(signal)));
/** A message that is its own root comes without 
oot. */
export const getMessageTarget = async (
  query: { organizationId: string; conversationId: string; messageId: string },
  signal?: AbortSignal,
) => {
  const target = await readResult(api.context["message-target"].$get({ query }, init(signal)));
  return { message: target.message, root: "root" in target ? target.root : target.message };
};
export const attachWork = (json: { organizationId: string; messageId: string; entityId: string }) =>
  readResult(api.context.links.$post({ json }));
export const detachWork = (json: { organizationId: string; messageId: string; entityId: string }) =>
  readResult(api.context.links.$delete({ json }));
export const getOrganizationPeople = (query: { organizationId: string }, signal?: AbortSignal) =>
  readResult(api.organizations.people.$get({ query }, init(signal)));
export const listAgents = (signal?: AbortSignal) =>
  readResult(api.agents.list.$post({ json: {} }, init(signal)));
/** A new look, through the one write of every agent's settings. */
export const setAgentAvatar = (json: AgentAvatarChange) =>
  readResult(api.agents.actors.update.$post({ json }));
