import type { BillingFacts } from "@substrate/contracts/billing";
import type { ActorType } from "@substrate/contracts/records";

import { AccessDeniedError } from "../../errors";
import { activeActorCondition } from "../actors/access";
import { actorDisplayName } from "../actors/display-name";
import { ensureHumanActor } from "../actors/provisioning/provisioning";
import { actors } from "../actors/schema";
import { userAgents } from "../actors/user-agents.schema";
import { user } from "../authentication/schema";
import { billingFactColumns, billingFacts } from "../billing/access";
import { organizationBilling } from "../billing/schema";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import { adminRoleCondition } from "../organizations/roles";
import { member, organization } from "../organizations/schema";
import { RepositoryContext, type ActorScope } from "../repository-context";
import type { SessionIdentity, WorkspaceScope } from "./identity";
import { and, eq, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";

const actorSelection = { entityId: actors.entityId, name: actorDisplayName(), type: actors.type };
const adminSelection = sql<boolean>`${adminRoleCondition(member.role)}`;

/**
 * An agent's workspace: its verified owner's membership and the agent's active actor. Read from
 * `user`, with these joins and condition; `actor` names the agent's actor row.
 */
export const agentWorkspace = {
  selection: {
    userName: user.name,
    actor: actorSelection,
    admin: adminSelection,
    disabledApps: userAgents.disabledApps,
  },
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
      sql`${user.banned} IS NOT TRUE`,
      eq(member.organizationId, scope.organizationId),
      activeActorCondition(),
      isNull(entities.deletedAt),
    ),
};

/** The workspace of an agent whose row `agentWorkspace` read. */
export function resolvedAgentWorkspace(
  db: DatabaseExecutor,
  scope: SessionIdentity & Pick<ActorScope, "disabledApps">,
  row: {
    userName: string;
    actor: { entityId: string; name: string; type: ActorType };
    admin: boolean;
    disabledApps: typeof userAgents.$inferSelect.disabledApps;
  },
) {
  const { actor, userName, admin } = row;
  const resolved = {
    userId: scope.userId,
    organizationId: scope.organizationId,
    actorEntityId: actor.entityId,
    // A setting can change between credential verification and execution. Honor both restrictions.
    disabledApps: scope.disabledApps?.length
      ? [...new Set([...scope.disabledApps, ...row.disabledApps])]
      : row.disabledApps,
    admin,
  };
  return { context: RepositoryContext.forExecutor(db, resolved), actor, userName, admin };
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
      billing: billingFactColumns,
      createdAt: organization.createdAt,
    })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .leftJoin(organizationBilling, eq(organizationBilling.organizationId, member.organizationId))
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
        sql`${user.banned} IS NOT TRUE`,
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
      context: RepositoryContext.forExecutor(db, scope),
      actor,
      userName,
      admin,
      billing: billingFacts(row.billing, row.createdAt),
    });
  }
  return workspaces;
}

const humanWorkspaceQueries = new WeakMap<
  DatabaseExecutor,
  ReturnType<typeof prepareHumanWorkspace>
>();

/**
 * Resolves the workspace of a session: its actor, role and billing facts, in one read. It does not
 * decide billing access; the request gates in `repositories.ts` do, so that internal callers and
 * the billing routes still resolve a locked workspace.
 */
export async function workspaceContext(
  db: DatabaseExecutor,
  scope: SessionIdentity & Pick<ActorScope, "disabledApps">,
) {
  let actor: { entityId: string; name: string; type: ActorType } | undefined;
  let userName: string;
  let admin: boolean;
  let billing: BillingFacts | null;
  if (scope.actorEntityId) {
    const [row] = await db
      .select({
        ...agentWorkspace.selection,
        billing: billingFactColumns,
        createdAt: organization.createdAt,
      })
      .from(user)
      .innerJoin(member, agentWorkspace.member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .innerJoin(actors, agentWorkspace.actors(eq(actors.entityId, scope.actorEntityId)))
      .innerJoin(userAgents, agentWorkspace.userAgents)
      .innerJoin(entities, agentWorkspace.entities)
      .leftJoin(organizationBilling, eq(organizationBilling.organizationId, member.organizationId))
      .where(agentWorkspace.where(scope));
    if (!row) throw new AccessDeniedError();
    return {
      ...resolvedAgentWorkspace(db, scope, row),
      billing: billingFacts(row.billing, row.createdAt),
    };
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
    ({ userName, admin } = row);
    billing = billingFacts(row.billing, row.createdAt);
    actor = row.actor ? { ...row.actor, name: userName } : undefined;
    if (!actor) {
      const created = await ensureHumanActor(db, scope);
      actor = { entityId: created.entityId, name: userName, type: created.type };
      await RepositoryContext.forRead(db, {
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
  const context = RepositoryContext.forExecutor(db, resolved);
  return { context, actor, userName, admin, billing };
}
