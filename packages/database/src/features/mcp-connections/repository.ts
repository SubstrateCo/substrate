import type { AgentRequestPayload } from "@substrate/contracts/agent-work";
import type {
  CreateManagedConnection,
  ManagedConnection,
  UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";
import {
  GOOGLE_WORKSPACE_ENDPOINT,
  googleWorkspacePolicy,
  googleWorkspaceSelection,
  type GoogleAccount,
} from "@substrate/contracts/mcp-connections/google";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { actors } from "../../core/actors/schema";
import { harnessAgent, userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { commit } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { isUuid } from "../../core/ids";
import { member } from "../../core/organizations/schema";
import { claimRequest, requestFingerprint } from "../../core/requests/once";
import { idempotentRequests } from "../../core/requests/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { hintAgentWork } from "../agent-work/hints";
import { requirePlace } from "../agent-work/place";
import { agentRequests } from "../agent-work/requests/requests.schema";
import { agentTurns } from "../agent-work/turns/turns.schema";
import { resolveAgentCall } from "../mcp/execution/turn";
import {
  managedMcpAssignments,
  managedMcpConnections,
  managedMcpGrants,
  managedMcpOAuthStates,
} from "./schema";
import { and, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";

type ConnectionInput = WorkspaceIdentity & { connectionId: string };
type TurnInput = WorkspaceIdentity & {
  turnId: string;
  attempt: number;
  agentId: string;
  installationId: string;
};
type AuthorizedInput = TurnInput & { connectionId: string; tool?: string };

// The managed API accepts opaque request IDs; the shared ledger stores UUIDs.
function ledgerRequestId(id: string) {
  if (isUuid(id)) return id;
  const hash = requestFingerprint(id);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}
const connectionKey = (input: ConnectionInput) =>
  and(
    eq(managedMcpConnections.organizationId, input.organizationId),
    eq(managedMcpConnections.id, input.connectionId),
  );
const grantKey = (input: ConnectionInput) =>
  and(
    eq(managedMcpGrants.organizationId, input.organizationId),
    eq(managedMcpGrants.connectionId, input.connectionId),
    eq(managedMcpGrants.userId, input.userId),
  );
const assignmentKey = (input: ConnectionInput & { agentId: string }) =>
  and(
    eq(managedMcpAssignments.organizationId, input.organizationId),
    eq(managedMcpAssignments.connectionId, input.connectionId),
    eq(managedMcpAssignments.agentId, input.agentId),
    eq(managedMcpAssignments.userId, input.userId),
  );

const grantRefreshAvailable = () =>
  or(
    isNull(managedMcpGrants.refreshLeaseId),
    sql`${managedMcpGrants.refreshLeaseExpiresAt} <= clock_timestamp()`,
  );

const ownsRefresh = (leaseId: string) =>
  and(
    eq(managedMcpGrants.refreshLeaseId, leaseId),
    sql`${managedMcpGrants.refreshLeaseExpiresAt} > clock_timestamp()`,
  );

function assignedTo(db: DatabaseExecutor, input: TurnInput) {
  return exists(
    db
      .select({ id: managedMcpAssignments.agentId })
      .from(managedMcpAssignments)
      .where(
        and(
          eq(managedMcpAssignments.organizationId, input.organizationId),
          eq(managedMcpAssignments.connectionId, managedMcpConnections.id),
          eq(managedMcpAssignments.userId, input.userId),
          eq(managedMcpAssignments.agentId, input.agentId),
          eq(managedMcpAssignments.enabled, true),
        ),
      ),
  );
}

function availableAtDestination(
  connection: Pick<ManagedConnection, "tier" | "auth" | "connected">,
  privateDestination = false,
) {
  return (
    ((connection.tier !== "personal" && connection.auth !== "oauth") || privateDestination) &&
    connection.connected
  );
}

async function membership(db: DatabaseExecutor, input: WorkspaceIdentity) {
  const [row] = await db
    .select({ role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(member.organizationId, input.organizationId),
        eq(member.userId, input.userId),
        eq(user.banned, false),
      ),
    );
  if (!row) throw new AccessDeniedError();
  return { canPublish: row.role === "owner" || row.role === "admin" };
}

function googleFields(
  c: typeof managedMcpConnections.$inferSelect,
  grant: typeof managedMcpGrants.$inferSelect | null,
): Pick<ManagedConnection, "googleAccount" | "googleLimit" | "googleRevision"> & {
  googleSubject?: string;
} {
  if (c.endpoint !== GOOGLE_WORKSPACE_ENDPOINT || !c.oauth) return {};
  try {
    const googleLimit = googleWorkspaceSelection({ ...c, oauth: c.oauth });
    const account = grant?.googleAccount ?? undefined;
    return {
      googleLimit,
      googleRevision: (grant?.version ?? 0) + 1,
      googleSubject: account?.sub,
      googleAccount: account && {
        email: account.email,
        alias: account.alias,
        services: account.services,
        access: account.access,
        revision: account.revision,
      },
    };
  } catch {
    // Invalid registrations remain visible to their managers for removal.
    return {};
  }
}

function formatConnection(
  row: {
    connection: typeof managedMcpConnections.$inferSelect;
    grant: typeof managedMcpGrants.$inferSelect | null;
  },
  input: WorkspaceIdentity,
  canPublish: boolean,
) {
  const c = row.connection;
  const google = googleFields(c, row.grant);
  const account = google.googleAccount;
  const isGoogle = c.endpoint === GOOGLE_WORKSPACE_ENDPOINT;
  const oauth =
    account && c.oauth
      ? {
          ...c.oauth,
          scopes: googleWorkspacePolicy({ services: account.services, access: account.access })
            .scopes,
        }
      : c.oauth;
  return {
    ...google,
    id: c.id,
    name: c.name,
    tier: c.tier,
    endpoint: c.endpoint,
    auth: c.auth,
    headerName: c.headerName ?? undefined,
    oauth: oauth ?? undefined,
    tools: isGoogle ? (row.grant?.googleAccount?.tools ?? []) : c.tools,
    connected:
      c.auth === "oauth"
        ? !!row.grant?.encryptedGrant && (!isGoogle || !!account)
        : c.auth === "none" || !!c.encryptedSecret,
    canManage: c.tier === "personal" ? c.ownerUserId === input.userId : canPublish,
    revision: c.revision,
    grantVersion: row.grant?.version ?? 0,
    encryptedSecret: c.encryptedSecret ?? undefined,
    encryptedGrant: row.grant?.encryptedGrant ?? undefined,
  };
}

function visibleConnections(db: DatabaseExecutor, input: WorkspaceIdentity, filter?: SQL) {
  return db
    .select({ connection: managedMcpConnections, grant: managedMcpGrants })
    .from(managedMcpConnections)
    .leftJoin(
      managedMcpGrants,
      and(
        eq(managedMcpGrants.organizationId, managedMcpConnections.organizationId),
        eq(managedMcpGrants.connectionId, managedMcpConnections.id),
        eq(managedMcpGrants.userId, input.userId),
      ),
    )
    .where(
      and(
        eq(managedMcpConnections.organizationId, input.organizationId),
        filter,
        or(
          eq(managedMcpConnections.tier, "workspace"),
          eq(managedMcpConnections.ownerUserId, input.userId),
        ),
      ),
    );
}

async function resolveCredential(db: DatabaseExecutor, input: ConnectionInput) {
  const { canPublish } = await membership(db, input);
  const [row] = await visibleConnections(
    db,
    input,
    eq(managedMcpConnections.id, input.connectionId),
  );
  if (!row) throw new AccessDeniedError();
  return formatConnection(row, input, canPublish);
}

async function resolve(db: DatabaseExecutor, input: ConnectionInput) {
  const credential = await resolveCredential(db, input);
  const assigned = await db
    .select({ id: managedMcpAssignments.agentId })
    .from(managedMcpAssignments)
    .where(
      and(
        eq(managedMcpAssignments.organizationId, input.organizationId),
        eq(managedMcpAssignments.connectionId, input.connectionId),
        eq(managedMcpAssignments.userId, input.userId),
        eq(managedMcpAssignments.enabled, true),
      ),
    );
  return { ...credential, agentIds: assigned.map((a) => a.id) };
}

function redacted(c: Awaited<ReturnType<typeof resolve>>): ManagedConnection {
  const {
    encryptedSecret: _secret,
    encryptedGrant: _grant,
    revision: _revision,
    grantVersion: _version,
    googleSubject: _subject,
    ...view
  } = c;
  return view;
}

async function manageable(db: DatabaseExecutor, input: ConnectionInput) {
  const connection = await resolve(db, input);
  if (!connection.canManage) throw new AccessDeniedError();
  return connection;
}

async function toolManager(db: DatabaseExecutor, input: ConnectionInput) {
  const connection = await resolve(db, input);
  if (!connection.canManage && !connection.googleAccount) throw new AccessDeniedError();
  return connection;
}

async function hasAssignedAgents(db: DatabaseExecutor, input: ConnectionInput) {
  const [assignment] = await db
    .select({ id: managedMcpAssignments.agentId })
    .from(managedMcpAssignments)
    .where(
      and(
        eq(managedMcpAssignments.organizationId, input.organizationId),
        eq(managedMcpAssignments.connectionId, input.connectionId),
        eq(managedMcpAssignments.enabled, true),
      ),
    )
    .limit(1);
  return !!assignment;
}

async function live(db: DatabaseExecutor, input: TurnInput) {
  if (![input.turnId, input.agentId, input.installationId].every(isUuid))
    throw new AccessDeniedError();
  const call = await resolveAgentCall(
    db,
    {
      organizationId: input.organizationId,
      userId: input.userId,
      userAgentId: input.agentId,
      installationId: input.installationId,
    },
    { turnId: input.turnId, attempt: input.attempt },
  );
  const turn = call.live();
  const restrictedMode =
    turn.kind === "unattended" || turn.sessionKind === "memory" || turn.handoff;
  const delegated = turn.collaborationRootTurnId && turn.collaborationRootTurnId !== turn.turnId;
  if (restrictedMode || turn.review || delegated) throw new AccessDeniedError();
  const [running] = await db
    .select({ id: agentTurns.id })
    .from(agentTurns)
    .where(and(eq(agentTurns.id, turn.turnId), eq(agentTurns.status, "running")));
  if (!running) throw new AccessDeniedError();
  if (turn.origin) await requirePlace(db, call.identity, turn.origin);
  if (turn.destination) await requirePlace(db, call.identity, turn.destination);
  return { ...call, turn };
}

async function authorizeWithCall(db: DatabaseExecutor, input: AuthorizedInput) {
  const call = await live(db, input);
  const { canPublish } = await membership(db, input);
  const [row] = await visibleConnections(
    db,
    input,
    and(eq(managedMcpConnections.id, input.connectionId), assignedTo(db, input)),
  );
  if (!row) throw new AccessDeniedError();
  const connection = formatConnection(row, input, canPublish);
  if (
    !availableAtDestination(connection, call.turn.privateDestination) ||
    (input.tool !== undefined && !connection.tools.includes(input.tool))
  )
    throw new AccessDeniedError();
  return { connection, call };
}

async function authorize(db: DatabaseExecutor, input: AuthorizedInput) {
  return (await authorizeWithCall(db, input)).connection;
}

async function listConnections(db: DatabaseExecutor, input: WorkspaceIdentity, filter?: SQL) {
  const { canPublish } = await membership(db, input);
  const rows = await visibleConnections(db, input, filter);
  if (!rows.length) return { canPublish, connections: [] };
  const assignments = await db
    .select({
      connectionId: managedMcpAssignments.connectionId,
      agentId: managedMcpAssignments.agentId,
    })
    .from(managedMcpAssignments)
    .where(
      and(
        eq(managedMcpAssignments.organizationId, input.organizationId),
        inArray(
          managedMcpAssignments.connectionId,
          rows.map((row) => row.connection.id),
        ),
        eq(managedMcpAssignments.userId, input.userId),
        eq(managedMcpAssignments.enabled, true),
      ),
    );
  const agentsByConnection = new Map<string, string[]>();
  for (const assignment of assignments) {
    const list = agentsByConnection.get(assignment.connectionId);
    if (list) list.push(assignment.agentId);
    else agentsByConnection.set(assignment.connectionId, [assignment.agentId]);
  }
  return {
    canPublish,
    connections: rows.map((row) =>
      redacted({
        ...formatConnection(row, input, canPublish),
        agentIds: agentsByConnection.get(row.connection.id) ?? [],
      }),
    ),
  };
}

export const managedMcp = {
  openPrompt(
    db: DatabaseExecutor,
    input: AuthorizedInput & {
      payload: Extract<AgentRequestPayload, { type: "approval" }>;
      expiresAt: Date;
      revision: number;
      grantVersion: number;
    },
  ) {
    return commit(db, async (tx) => {
      const { call, connection } = await authorizeWithCall(tx, input);
      if (
        !input.tool ||
        connection.revision !== input.revision ||
        connection.grantVersion !== input.grantVersion
      )
        throw new ConflictError("The managed connection changed.");
      const place = call.turn.destination ?? call.turn.origin;
      const [prompt] = await tx
        .insert(agentRequests)
        .values({
          organizationId: input.organizationId,
          ownerUserId: input.userId,
          userAgentId: input.agentId,
          agentActorEntityId: call.identity.actorEntityId,
          sessionKey: call.turn.sessionKey,
          turnId: input.turnId,
          conversationId: place?.conversationId,
          threadId: place?.threadId,
          kind: "permission",
          mode: "blocking",
          nativeRequestId: `managed-mcp:${crypto.randomUUID()}`,
          payload: input.payload,
          expiresAt: input.expiresAt,
        })
        .returning({ id: agentRequests.id });
      hintAgentWork(tx, input);
      return prompt!.id;
    });
  },
  async promptAnswer(db: DatabaseExecutor, input: TurnInput & { promptId: string }) {
    const [prompt] = await db
      .select({
        status: agentRequests.status,
        response: agentRequests.response,
      })
      .from(agentRequests)
      .where(
        and(
          eq(agentRequests.id, input.promptId),
          eq(agentRequests.organizationId, input.organizationId),
          eq(agentRequests.ownerUserId, input.userId),
          eq(agentRequests.userAgentId, input.agentId),
          eq(agentRequests.turnId, input.turnId),
          sql`${agentRequests.nativeRequestId} like 'managed-mcp:%'`,
          sql`${agentRequests.expiresAt} > clock_timestamp()`,
        ),
      );
    if (prompt?.status === "pending") return null;
    if (prompt?.status !== "resolved" || prompt.response?.type !== "approval")
      throw new ConflictError("The managed request closed.");
    return prompt.response.optionId;
  },
  resolve,
  resolveCredential,
  authorize,
  async toolSelection(db: DatabaseExecutor, input: ConnectionInput) {
    const connection = await toolManager(db, input);
    return {
      connection,
      hasAssignedAgents: connection.googleAccount
        ? connection.agentIds.length > 0
        : await hasAssignedAgents(db, input),
    };
  },
  async updateTools(db: DatabaseExecutor, input: ConnectionInput & UpdateManagedConnectionTools) {
    await db.transaction(async (tx) => {
      const current = await toolManager(tx, input);
      if (current.endpoint === GOOGLE_WORKSPACE_ENDPOINT) {
        if (!current.googleAccount || !current.connected) throw new AccessDeniedError();
        const [updated] = await tx
          .update(managedMcpGrants)
          .set({
            googleAccount: sql`jsonb_set(${managedMcpGrants.googleAccount}, '{tools}', ${JSON.stringify(input.tools)}::jsonb)`,
            version: sql`${managedMcpGrants.version}+1`,
          })
          .where(
            and(
              grantKey(input),
              eq(managedMcpGrants.version, input.revision),
              grantRefreshAvailable(),
            ),
          )
          .returning({ version: managedMcpGrants.version });
        if (!updated) throw new ConflictError("Account changed. Probe it again before saving.");
        if (!input.confirmExpansion && input.tools.some((tool) => !current.tools.includes(tool)))
          throw new ValidationError("Confirm the new tools for this account.");
        return;
      }
      const [updated] = await tx
        .update(managedMcpConnections)
        .set({ tools: input.tools, revision: sql`${managedMcpConnections.revision} + 1` })
        .where(and(connectionKey(input), eq(managedMcpConnections.revision, input.revision)))
        .returning({ id: managedMcpConnections.id });
      if (!updated) throw new ConflictError("Connection changed. Probe it again before saving.");
      if (
        !input.confirmExpansion &&
        input.tools.some((tool) => !current.tools.includes(tool)) &&
        (await hasAssignedAgents(tx, input))
      )
        throw new ValidationError("Confirm the new read tools for all assigned agents.");
    });
  },
  list(db: DatabaseExecutor, input: WorkspaceIdentity) {
    return listConnections(db, input);
  },
  async create(
    db: DatabaseExecutor,
    input: WorkspaceIdentity &
      Omit<CreateManagedConnection, "secret"> & { id: string; encryptedSecret?: string },
  ) {
    await db.transaction(async (tx) => {
      const { canPublish } = await membership(tx, input);
      if (input.tier === "workspace" && !canPublish) throw new AccessDeniedError();
      await tx.insert(managedMcpConnections).values({
        organizationId: input.organizationId,
        id: input.id,
        ownerUserId: input.userId,
        name: input.name,
        tier: input.tier,
        endpoint: input.endpoint,
        auth: input.auth,
        headerName: input.headerName,
        oauth: input.oauth,
        tools: input.tools,
        encryptedSecret: input.encryptedSecret,
      });
    });
  },
  async remove(db: DatabaseExecutor, input: ConnectionInput) {
    await db.transaction(async (tx) => {
      await manageable(tx, input);
      await tx.delete(managedMcpConnections).where(connectionKey(input));
    });
  },
  async assign(
    db: DatabaseExecutor,
    input: ConnectionInput & { agentId: string; enabled: boolean },
  ) {
    if (!isUuid(input.agentId)) throw new AccessDeniedError();
    await db.transaction(async (tx) => {
      const connection = await resolve(tx, input);
      // Serialize assignment with allowlist approval without changing credentials or its revision.
      const [same] = await tx
        .update(managedMcpConnections)
        .set({ revision: managedMcpConnections.revision })
        .where(and(connectionKey(input), eq(managedMcpConnections.revision, connection.revision)))
        .returning({ id: managedMcpConnections.id });
      if (!same) throw new ConflictError("Connection changed. Review its tools before assigning.");
      // Marketplace configures paused agents. Dispatch still requires a live turn.
      const [agent] = await tx
        .select({ id: userAgents.id })
        .from(userAgents)
        .innerJoin(
          actors,
          and(
            eq(actors.userAgentId, userAgents.id),
            eq(actors.organizationId, input.organizationId),
            isNull(actors.disabledAt),
          ),
        )
        .where(
          and(
            eq(userAgents.id, input.agentId),
            harnessAgent,
            eq(userAgents.userId, input.userId),
            eq(userAgents.organizationId, input.organizationId),
            isNull(userAgents.deletedAt),
          ),
        );
      if (!agent) throw new AccessDeniedError();
      if (input.enabled)
        await tx
          .insert(managedMcpAssignments)
          .values({
            organizationId: input.organizationId,
            connectionId: input.connectionId,
            userId: input.userId,
            agentId: input.agentId,
          })
          .onConflictDoUpdate({
            target: [
              managedMcpAssignments.organizationId,
              managedMcpAssignments.connectionId,
              managedMcpAssignments.agentId,
            ],
            set: { enabled: true },
          });
      else
        await tx.update(managedMcpAssignments).set({ enabled: false }).where(assignmentKey(input));
    });
  },
  async rotate(db: DatabaseExecutor, input: ConnectionInput & { encryptedSecret: string }) {
    await db.transaction(async (tx) => {
      await manageable(tx, input);
      await tx
        .update(managedMcpConnections)
        .set({
          encryptedSecret: input.encryptedSecret,
          revision: sql`${managedMcpConnections.revision} + 1`,
        })
        .where(connectionKey(input));
    });
  },
  async disconnect(db: DatabaseExecutor, input: ConnectionInput) {
    await db.transaction(async (tx) => {
      const c = await resolveCredential(tx, input);
      if (c.auth !== "oauth") throw new AccessDeniedError();
      await tx
        .insert(managedMcpGrants)
        .values({
          organizationId: input.organizationId,
          connectionId: input.connectionId,
          userId: input.userId,
          encryptedGrant: null,
        })
        .onConflictDoUpdate({
          target: [
            managedMcpGrants.organizationId,
            managedMcpGrants.connectionId,
            managedMcpGrants.userId,
          ],
          set: {
            encryptedGrant: null,
            version: sql`${managedMcpGrants.version} + 1`,
            refreshLeaseId: null,
            refreshLeaseExpiresAt: null,
          },
        });
    });
  },
  async saveGrant(
    db: DatabaseExecutor,
    input: ConnectionInput & {
      revision: number;
      grantVersion: number;
      encryptedGrant: string;
      googleAccount?: GoogleAccount;
      confirmExpansion?: boolean;
      leaseId?: string;
    },
  ) {
    await db.transaction(async (tx) => {
      const current = await resolveCredential(tx, input);
      if (current.auth !== "oauth" || current.revision !== input.revision)
        throw new ConflictError("Connection changed. Connect again.");
      const account = input.googleAccount;
      let expanded;
      if (account) {
        const limit = current.googleLimit;
        if (
          !limit ||
          !current.oauth ||
          (current.googleSubject && current.googleSubject !== account.sub)
        )
          throw new AccessDeniedError();
        const allowed = googleWorkspacePolicy({
          services: account.services,
          access: account.access,
        });
        if (account.tools.some((tool) => !allowed.tools.includes(tool)))
          throw new AccessDeniedError();
        const ceiling = googleWorkspacePolicy(limit);
        if (
          current.tier === "workspace" &&
          allowed.tools.some((tool) => !ceiling.tools.includes(tool))
        ) {
          if (!current.canManage || !ceiling.tools.every((tool) => allowed.tools.includes(tool)))
            throw new AccessDeniedError();
          expanded = { ...current.oauth, scopes: allowed.scopes };
        }
      }
      // A guarded parent write serializes publication changes with grant persistence without explicit locks.
      const [same] = await tx
        .update(managedMcpConnections)
        .set(
          expanded
            ? { oauth: expanded, revision: current.revision + 1 }
            : { revision: managedMcpConnections.revision },
        )
        .where(and(connectionKey(input), eq(managedMcpConnections.revision, input.revision)))
        .returning({ id: managedMcpConnections.id });
      if (!same) throw new ConflictError("Connection changed. Connect again.");
      const addsTools = account?.tools.some((tool) => !current.tools.includes(tool));
      if (addsTools && !input.confirmExpansion && (await resolve(tx, input)).agentIds.length)
        throw new ValidationError("Confirm new access for attached agents.");
      const values = {
        organizationId: input.organizationId,
        connectionId: input.connectionId,
        userId: input.userId,
        encryptedGrant: input.encryptedGrant,
        googleAccount: account,
      };
      const saved =
        input.grantVersion === 0
          ? await tx
              .insert(managedMcpGrants)
              .values(values)
              .onConflictDoNothing()
              .returning({ version: managedMcpGrants.version })
          : await tx
              .update(managedMcpGrants)
              .set({
                encryptedGrant: input.encryptedGrant,
                googleAccount: account,
                version: sql`${managedMcpGrants.version} + 1`,
                refreshLeaseId: null,
                refreshLeaseExpiresAt: null,
              })
              .where(
                and(
                  grantKey(input),
                  eq(managedMcpGrants.version, input.grantVersion),
                  input.leaseId ? ownsRefresh(input.leaseId) : grantRefreshAvailable(),
                ),
              )
              .returning({ version: managedMcpGrants.version });
      if (!saved.length) throw new ConflictError("Account authorization changed. Connect again.");
    });
  },
  async assigned(db: DatabaseExecutor, input: TurnInput) {
    const { turn } = await live(db, input);
    const { connections: rows } = await listConnections(db, input, assignedTo(db, input));
    return rows.filter(
      (c) =>
        c.agentIds.includes(input.agentId) && availableAtDestination(c, turn.privateDestination),
    );
  },
  async createOAuthState(
    db: DatabaseExecutor,
    input: ConnectionInput & {
      stateHash: string;
      encryptedState: string;
      expiresAt: Date;
      revision: number;
      grantVersion: number;
    },
  ) {
    await db.transaction(async (tx) => {
      const c = await resolveCredential(tx, input);
      if (
        c.auth !== "oauth" ||
        c.revision !== input.revision ||
        c.grantVersion !== input.grantVersion
      )
        throw new ConflictError("Account authorization changed.");
      await tx
        .delete(managedMcpOAuthStates)
        .where(
          and(
            eq(managedMcpOAuthStates.organizationId, input.organizationId),
            eq(managedMcpOAuthStates.userId, input.userId),
            sql`${managedMcpOAuthStates.expiresAt} <= clock_timestamp()`,
          ),
        );
      await tx.insert(managedMcpOAuthStates).values(input);
    });
  },
  async consumeOAuthState(db: DatabaseExecutor, input: WorkspaceIdentity & { stateHash: string }) {
    await membership(db, input);
    const [state] = await db
      .delete(managedMcpOAuthStates)
      .where(
        and(
          eq(managedMcpOAuthStates.organizationId, input.organizationId),
          eq(managedMcpOAuthStates.userId, input.userId),
          eq(managedMcpOAuthStates.stateHash, input.stateHash),
        ),
      )
      .returning();
    if (!state || state.expiresAt.getTime() <= Date.now()) return undefined;
    const c = await resolveCredential(db, { ...input, connectionId: state.connectionId });
    if (c.revision !== state.revision || c.grantVersion !== state.grantVersion) return undefined;
    return { connectionId: state.connectionId, encryptedState: state.encryptedState };
  },
  async claimGrantRefresh(
    db: DatabaseExecutor,
    input: ConnectionInput & {
      revision: number;
      grantVersion: number;
      leaseId: string;
    },
  ) {
    return db.transaction(async (tx) => {
      const c = await resolveCredential(tx, input);
      if (c.auth !== "oauth" || c.revision !== input.revision || !c.encryptedGrant) return false;
      const [claimed] = await tx
        .update(managedMcpGrants)
        .set({
          refreshLeaseId: input.leaseId,
          refreshLeaseExpiresAt: sql`clock_timestamp() + interval '2 minutes'`,
        })
        .where(
          and(
            grantKey(input),
            eq(managedMcpGrants.version, input.grantVersion),
            grantRefreshAvailable(),
          ),
        )
        .returning({ id: managedMcpGrants.connectionId });
      return !!claimed;
    });
  },
  async releaseGrantRefresh(db: DatabaseExecutor, input: ConnectionInput & { leaseId: string }) {
    await db
      .update(managedMcpGrants)
      .set({ refreshLeaseId: null, refreshLeaseExpiresAt: null })
      .where(and(grantKey(input), eq(managedMcpGrants.refreshLeaseId, input.leaseId)));
  },
  async invalidateGrant(
    db: DatabaseExecutor,
    input: ConnectionInput & { revision: number; grantVersion: number; leaseId: string },
  ) {
    await db.transaction(async (tx) => {
      const c = await resolveCredential(tx, input);
      if (c.revision !== input.revision) return;
      await tx
        .update(managedMcpGrants)
        .set({
          encryptedGrant: null,
          version: sql`${managedMcpGrants.version} + 1`,
          refreshLeaseId: null,
          refreshLeaseExpiresAt: null,
        })
        .where(
          and(
            grantKey(input),
            eq(managedMcpGrants.version, input.grantVersion),
            ownsRefresh(input.leaseId),
          ),
        );
    });
  },
  async reserve(
    db: DatabaseExecutor,
    input: AuthorizedInput & { tool: string; requestId: string; fingerprint: string },
  ) {
    await db.transaction(async (tx) => {
      const { connection: c, call } = await authorizeWithCall(tx, input);
      const key = {
        organizationId: input.organizationId,
        actorEntityId: call.identity.actorEntityId,
        operation: "managed_mcp_call",
        requestId: ledgerRequestId(input.requestId),
      };
      const prior = await claimRequest(
        tx,
        key,
        requestFingerprint({
          connectionId: c.id,
          turnId: input.turnId,
          attempt: input.attempt,
          tool: input.tool,
          fingerprint: input.fingerprint,
          revision: c.revision,
          grantVersion: c.grantVersion,
        }),
      );
      if (prior)
        throw new ConflictError(
          "This managed request was already admitted. It cannot be replayed.",
        );
      const today = sql`(clock_timestamp() at time zone 'UTC')::date`;
      const [budget] = await tx
        .update(managedMcpAssignments)
        .set({
          budgetDay: today,
          callsToday: sql`case when ${managedMcpAssignments.budgetDay} = ${today} then ${managedMcpAssignments.callsToday} + 1 else 1 end`,
        })
        .where(
          and(
            assignmentKey(input),
            eq(managedMcpAssignments.enabled, true),
            or(
              sql`${managedMcpAssignments.budgetDay} <> ${today}`,
              sql`${managedMcpAssignments.callsToday} < 100`,
            ),
          ),
        )
        .returning({ id: managedMcpAssignments.agentId });
      if (!budget)
        throw new ConflictError(
          "This managed connection's daily call budget is exhausted or its assignment was removed.",
        );
      await tx
        .update(idempotentRequests)
        .set({
          result: {
            outcome: "reserved",
            connectionId: c.id,
            userId: input.userId,
            agentId: input.agentId,
            turnId: input.turnId,
            attempt: input.attempt,
            tool: input.tool,
            revision: c.revision,
            grantVersion: c.grantVersion,
          },
        })
        .where(
          and(
            eq(idempotentRequests.organizationId, key.organizationId),
            eq(idempotentRequests.actorEntityId, key.actorEntityId),
            eq(idempotentRequests.operation, key.operation),
            eq(idempotentRequests.requestId, key.requestId),
          ),
        );
    });
  },
  async settle(
    db: DatabaseExecutor,
    input: WorkspaceIdentity & {
      agentId: string;
      requestId: string;
      outcome: "succeeded" | "failed" | "uncertain";
    },
  ) {
    await membership(db, input);
    const [actor] = await db
      .select({ id: actors.entityId })
      .from(actors)
      .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .where(
        and(
          eq(actors.organizationId, input.organizationId),
          eq(actors.userAgentId, input.agentId),
          eq(userAgents.userId, input.userId),
        ),
      );
    if (!actor) throw new AccessDeniedError();
    await db
      .update(idempotentRequests)
      .set({
        result: sql`${idempotentRequests.result} || ${JSON.stringify({ outcome: input.outcome })}::jsonb`,
      })
      .where(
        and(
          eq(idempotentRequests.organizationId, input.organizationId),
          eq(idempotentRequests.actorEntityId, actor.id),
          eq(idempotentRequests.operation, "managed_mcp_call"),
          eq(idempotentRequests.requestId, ledgerRequestId(input.requestId)),
          sql`${idempotentRequests.result}->>'outcome' = 'reserved'`,
        ),
      );
  },
};
