import { actorAuthorKind } from "../../../core/actors/display-name";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { messagingMessages } from "../schema";
import { eq, sql } from "drizzle-orm";
import { alias, type PgSelectQueryBuilder } from "drizzle-orm/pg-core";

// Aliases keep the settler's joins apart from the author's joins on the same tables.
const settler = alias(actors, "settler");
const settlerUser = alias(user, "settler_user");
const settlerAgent = alias(userAgents, "settler_agent");

/** Joins the actor who settled each message. Open messages join nothing. */
export function joinSettler<T extends PgSelectQueryBuilder>(query: T) {
  return query
    .leftJoin(settler, eq(settler.entityId, messagingMessages.settledByActorEntityId))
    .leftJoin(settlerUser, eq(settlerUser.id, settler.userId))
    .leftJoin(settlerAgent, eq(settlerAgent.id, settler.userAgentId));
}

/** The settler's current name, or null while the message is open. Needs `joinSettler`. */
export function settledByName() {
  return sql<string | null>`case when ${settler.entityId} is null then null
    when ${settler.type} = 'agent' then coalesce(${settlerAgent.name}, 'Agent')
    else ${settlerUser.name} end`;
}

/** The settler as an agent tool shows an author. Needs `joinSettler`. */
export function settlerSelection(ownerUserId: string) {
  return {
    settledAt: messagingMessages.settledAt,
    settlerId: settler.entityId,
    settlerName: settledByName(),
    settlerType: settler.type,
    settlerKind: actorAuthorKind(ownerUserId, settler),
  };
}
