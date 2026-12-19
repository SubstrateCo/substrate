import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import type { ActorColumns } from "./display-name";
import { actors } from "./schema";
import { userAgents } from "./user-agents.schema";
import { sql } from "drizzle-orm";

export function joinedActorAvatar(actor: ActorColumns = actors) {
  return sql<AgentAvatarCode | null>`case when ${actor.type} = 'agent'
    then ${userAgents.avatarCode} end`;
}

/**
 * The provider of an external agent, for every viewer of the actor: their messages can reach that
 * third party. Null for harness agents and people. Uses the join `joinActorAccount` makes.
 */
export function joinedActorProvider(actor: ActorColumns = actors) {
  return sql<ExternalProvider | null>`case when ${actor.type} = 'agent'
    then ${userAgents.provider} end`;
}
