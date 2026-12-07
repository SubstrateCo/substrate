import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import type { ActorColumns } from "./display-name";
import { externalAssistants } from "./external-assistants.schema";
import { actors } from "./schema";
import { userAgents } from "./user-agents.schema";
import { sql } from "drizzle-orm";

export function joinedActorAvatar(actor: ActorColumns = actors) {
  return sql<AgentAvatarCode | null>`case when ${actor.type} = 'agent'
    then coalesce(${userAgents.avatarCode}, ${externalAssistants.avatarCode}) end`;
}

/**
 * The provider of an external assistant, for every viewer of the actor: their messages can reach
 * that third party. Null for internal agents and people. Uses the join `joinActorAccount` makes.
 */
export function joinedActorProvider(actor: ActorColumns = actors) {
  return sql<ExternalProvider | null>`case when ${actor.type} = 'agent'
    then ${externalAssistants.provider} end`;
}
