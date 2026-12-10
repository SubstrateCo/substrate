import type { ActivityActor } from "@substrate/contracts/activity";
import { agentAvatarCode } from "@substrate/contracts/agents";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { and, eq, sql } from "drizzle-orm";
import { alias, type PgSelectQueryBuilder } from "drizzle-orm/pg-core";

export function joinCrmActorPerson<T extends PgSelectQueryBuilder>(query: T) {
  const person = alias(actors, "crm_actor_person");
  return query
    .leftJoin(userAgents, and(eq(actors.type, "agent"), eq(userAgents.id, actors.userAgentId)))
    .leftJoin(
      person,
      and(
        eq(person.organizationId, actors.organizationId),
        eq(person.type, "human"),
        eq(person.userId, sql`coalesce(${actors.userId}, ${userAgents.userId})`),
      ),
    )
    .leftJoin(user, eq(user.id, person.userId));
}

export function crmActorView(
  type: ActivityActor["type"],
  personName: string | null,
  agentName: string | null,
  avatarCode: string | null,
): Pick<ActivityActor, "type" | "displayName" | "avatar"> {
  const actor: Pick<ActivityActor, "type" | "displayName" | "avatar"> = {
    type,
    displayName:
      type === "agent"
        ? `${agentName ?? "Deleted agent"} on behalf of ${personName ?? "a former member"}`
        : (personName ?? "Former member"),
  };
  if (type === "agent") actor.avatar = agentAvatarCode.safeParse(avatarCode).data ?? null;
  return actor;
}
