import { AccessDeniedError } from "../../errors";
import { activeActorCondition } from "../actors/access";
import { actorDisplayName } from "../actors/display-name";
import { externalAssistants } from "../actors/external-assistants.schema";
import { ensureHumanActor } from "../actors/provisioning/provisioning";
import { actors } from "../actors/schema";
import { userAgents } from "../actors/user-agents.schema";
import { user } from "../authentication/schema";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import { adminRoleCondition } from "../organizations/roles";
import { member } from "../organizations/schema";
import { RepositoryContext } from "../repository-context";
import type { SessionIdentity, WorkspaceScope } from "./identity";
import { and, eq, isNotNull, isNull, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";

const actorSelection = { entityId: actors.entityId, name: actorDisplayName(), type: actors.type };
const adminSelection = sql<boolean>`${adminRoleCondition(member.role)}`;

/**
 * An agent's workspace: its verified owner's membership and the agent's active actor. Read from
 * `user`, with these joins and condition; `actor` names the agent's actor row.
 */
export const agentWorkspace = {
  selection: { userName: user.name, actor: actorSelection, admin: adminSelection },
  member: eq(member.userId, user.id),
  actors: (actor: SQL | undefined) =>
    and(actor, eq(actors.organizationId, member.organizationId), eq(actors.type, "agent")),
  userAgents: and(eq(userAgents.id, actors.userAgentId), eq(userAgents.userId, user.id)),
  entities: and(
    eq(entities.entityId, actors.entityId),
    eq(entities.organizationId, actors.organizationId),
  ),
  where: (scope: { userId: string; organizationId: string }) =>
    and(
      eq(user.id, scope.userId),
      eq(user.emailVerified, true),
      eq(member.organizationId, scope.organizationId),
      activeActorCondition(),
      isNull(entities.deletedAt),
    ),
};

/** The workspace of an agent whose row `agentWorkspace` read. */
export function resolvedAgentWorkspace(
  db: DatabaseExecutor,
  scope: { userId: string; organizationId: string },
  row: {
    userName: string;
    actor: { entityId: string; name: string; type: "human" | "agent" };
    admin: boolean;
  },
) {
  const { actor, userName, admin } = row;
  const resolved: WorkspaceScope = {
    userId: scope.userId,
    organizationId: scope.organizationId,
    actorEntityId: actor.entityId,
    admin,
  };
  // An agent's own workspace never lists its owner's assistants' requests.
  return {
    context: new RepositoryContext(db, resolved),
    actor,
    userName,
    admin,
    externalAssistants: false,
  };
}

export type ResolvedWorkspace = Awaited<ReturnType<typeof workspaceContext>>;

function humanWorkspaces(
  db: DatabaseExecutor,
  userId: string | SQLWrapper,
  organizationId?: SQLWrapper,
) {
  return db
    .select({
      organizationId: member.organizationId,
      userName: user.name,
      actor: { entityId: actors.entityId, type: actors.type },
      admin: adminSelection,
      disabledAt: actors.disabledAt,
      deletedAt: entities.deletedAt,
      // Whether the person owns an external assistant here, so owner views read its requests
      // only then. One probe of `external_assistants_owner_id_unique` in the cached read.
      externalAssistants: sql<boolean>`EXISTS (
        SELECT 1 FROM ${externalAssistants} owned_assistant
        WHERE owned_assistant.user_id = ${user.id}
          AND owned_assistant.organization_id = ${member.organizationId}
          AND owned_assistant.deleted_at IS NULL
      )`,
    })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .leftJoin(
      actors,
      and(eq(actors.organizationId, member.organizationId), eq(actors.userId, user.id)),
    )
    .leftJoin(
      entities,
      and(
        eq(entities.entityId, actors.entityId),
        eq(entities.organizationId, actors.organizationId),
      ),
    )
    .where(
      and(
        eq(user.id, userId),
        eq(user.emailVerified, true),
        organizationId === undefined ? undefined : eq(member.organizationId, organizationId),
      ),
    );
}

function prepareHumanWorkspace(db: DatabaseExecutor) {
  return humanWorkspaces(db, sql.placeholder("userId"), sql.placeholder("organizationId")).prepare(
    "human_workspace",
  );
}

/**
 * Resolves all of a verified human's workspaces in one read, keyed by organization, as
 * `workspaceContext` resolves each one. Workspaces where the human's actor is disabled or deleted
 * are left out. `null` marks a workspace without an actor yet: `workspaceContext` provisions it.
 */
export async function humanWorkspaceContexts(db: DatabaseExecutor, userId: string) {
  const workspaces = new Map<string, ResolvedWorkspace | null>();
  for (const row of await humanWorkspaces(db, userId)) {
    if (row.disabledAt || row.deletedAt) continue;
    if (!row.actor) {
      workspaces.set(row.organizationId, null);
      continue;
    }
    const { userName, admin } = row;
    const actor = { ...row.actor, name: userName };
    const scope: WorkspaceScope = {
      userId,
      organizationId: row.organizationId,
      actorEntityId: actor.entityId,
      admin,
    };
    workspaces.set(row.organizationId, {
      context: new RepositoryContext(db, scope),
      actor,
      userName,
      admin,
      externalAssistants: row.externalAssistants,
    });
  }
  return workspaces;
}

const humanWorkspaceQueries = new WeakMap<
  DatabaseExecutor,
  ReturnType<typeof prepareHumanWorkspace>
>();

export async function workspaceContext(db: DatabaseExecutor, scope: SessionIdentity) {
  let actor: { entityId: string; name: string; type: "human" | "agent" } | undefined;
  let userName: string;
  let admin: boolean;
  // An agent's own workspace never lists its owner's assistants' requests.
  let ownsAssistants = false;
  if (scope.actorEntityId) {
    // The actor is the user's own agent or external assistant.
    const [row] = await db
      .select(agentWorkspace.selection)
      .from(user)
      .innerJoin(member, agentWorkspace.member)
      .innerJoin(actors, agentWorkspace.actors(eq(actors.entityId, scope.actorEntityId)))
      .leftJoin(userAgents, agentWorkspace.userAgents)
      .leftJoin(
        externalAssistants,
        and(
          eq(externalAssistants.id, actors.externalAssistantId),
          eq(externalAssistants.userId, user.id),
        ),
      )
      .innerJoin(entities, agentWorkspace.entities)
      .where(
        and(
          agentWorkspace.where(scope),
          or(isNotNull(userAgents.id), isNotNull(externalAssistants.id)),
        ),
      );
    if (!row) throw new AccessDeniedError();
    ({ actor, userName, admin } = row);
  } else {
    let query = humanWorkspaceQueries.get(db);
    if (!query) {
      query = prepareHumanWorkspace(db);
      humanWorkspaceQueries.set(db, query);
    }
    const [row] = await query.execute({
      userId: scope.userId,
      organizationId: scope.organizationId,
    });
    if (!row || row.disabledAt || row.deletedAt) throw new AccessDeniedError();
    ({ userName, admin, externalAssistants: ownsAssistants } = row);
    actor = row.actor ? { ...row.actor, name: userName } : undefined;
    if (!actor) {
      const created = await ensureHumanActor(db, scope);
      actor = { entityId: created.entityId, name: userName, type: created.type };
      await new RepositoryContext(db, {
        organizationId: scope.organizationId,
        actorEntityId: actor.entityId,
      }).requireActiveActor();
    }
  }
  const resolved: WorkspaceScope = {
    userId: scope.userId,
    organizationId: scope.organizationId,
    actorEntityId: actor.entityId,
    admin,
  };
  const context = new RepositoryContext(db, resolved);
  return { context, actor, userName, admin, externalAssistants: ownsAssistants };
}
