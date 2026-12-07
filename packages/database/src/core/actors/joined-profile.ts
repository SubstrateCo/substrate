import { managedPicture } from "@substrate/contracts/files/pictures";

import { user } from "../authentication/schema";
import { member } from "../organizations/schema";
import type { ActorColumns } from "./display-name";
import { externalAssistants } from "./external-assistants.schema";
import { actors } from "./schema";
import { userAgents } from "./user-agents.schema";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { PgSelectQueryBuilder } from "drizzle-orm/pg-core";

export function joinActorAccount<T extends PgSelectQueryBuilder>(
  query: T,
  actor: ActorColumns = actors,
) {
  return query
    .leftJoin(userAgents, eq(userAgents.id, actor.userAgentId))
    .leftJoin(externalAssistants, eq(externalAssistants.id, actor.externalAssistantId))
    .leftJoin(user, eq(user.id, actor.userId));
}

export function joinActorProfile<T extends PgSelectQueryBuilder>(
  query: T,
  organizationId: string,
  actor: ActorColumns = actors,
) {
  return joinActorAccount(query, actor).leftJoin(
    member,
    and(eq(member.userId, actor.userId), eq(member.organizationId, organizationId)),
  );
}

export function joinedActorName(actor: ActorColumns = actors) {
  return sql<string>`case when ${actor.type} = 'agent'
    then coalesce(${userAgents.name}, ${externalAssistants.name}, 'Agent')
    else ${user.name} end`;
}

function managedPictureOf(value: string | null) {
  const parsed = managedPicture.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * A person's picture, shown when the joined `member` row makes them a workspace member, or when
 * `shared` holds: the caller's proof that the viewer may see it, such as a shared conversation.
 */
export function joinedActorPicture(actor: ActorColumns = actors, shared?: SQL) {
  return sql<string | null>`case when ${actor.type} = 'agent' then null
    else ${memberPicture(shared)} end`.mapWith(managedPictureOf);
}

/** A person's picture, shown when they are a workspace member or when `shared` holds. */
export function memberPicture(shared?: SQL) {
  const visible = shared
    ? sql`(${member.id} is not null or ${shared})`
    : sql`${member.id} is not null`;
  return sql<string | null>`case when ${visible} then ${user.image} end`.mapWith(managedPictureOf);
}
