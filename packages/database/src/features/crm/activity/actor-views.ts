import type { ActivityActor } from "@substrate/contracts/activity";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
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
      externalAssistants,
      and(eq(actors.type, "agent"), eq(externalAssistants.id, actors.externalAssistantId)),
    )
    .leftJoin(
      person,
      and(
        eq(person.organizationId, actors.organizationId),
        eq(person.type, "human"),
        eq(
          person.userId,
          sql`coalesce(${actors.userId}, ${userAgents.userId}, ${externalAssistants.userId})`,
        ),
      ),
    )
    .leftJoin(user, eq(user.id, person.userId));
}

export function crmActorView(
  type: ActivityActor["type"],
  personName: string | null,
): Pick<ActivityActor, "type" | "displayName"> {
  return {
    type,
    displayName:
      type === "agent"
        ? `Agent on behalf of ${personName ?? "a former member"}`
        : (personName ?? "Former member"),
  };
}
