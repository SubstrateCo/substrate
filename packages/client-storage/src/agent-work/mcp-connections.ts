import {
  harnessMcpServer,
  maxHarnessMcpServers,
  maxMcpConnections,
  mcpConnectionSchema,
  oauthClientSecretKey,
  type HarnessMcpServer,
  type McpConnection,
  type McpConnectionInput,
} from "@substrate/contracts/harness-runtime";

import type { LocalTransaction, RunTransaction } from "../database.ts";
import { agentMcpConnections, mcpConnections, mcpSecrets } from "../schema/index.ts";
import { and, asc, count, eq, getTableColumns, inArray, sql } from "drizzle-orm";

/** Vault names that belong to the OAuth sign-in, not to a header or variable. */
export const oauthStateKey = "oauth:state";

interface StoredMcpConnection {
  connection: McpConnection;
  /** Names of stored secrets. */
  secrets: string[];
  agentIds: string[];
  /** The server's icon as a data URI, or null. */
  icon: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Encrypted values to write with a save. null deletes a value. */
type SecretChanges = Record<string, string | null>;

/** The secret names a connection can hold. Others are dropped when it is saved. */
function allowedSecrets(connection: McpConnection) {
  const names =
    connection.transport === "stdio" ? connection.secretEnvironment : connection.secretHeaders;
  const allowed = new Set<string>(names);
  if (connection.transport !== "stdio" && connection.auth.type === "oauth") {
    allowed.add(oauthStateKey);
    if (connection.auth.clientId) allowed.add(oauthClientSecretKey);
  }
  return allowed;
}

const connectionWhere = (organizationId: string, id: string) =>
  and(eq(mcpConnections.organizationId, organizationId), eq(mcpConnections.id, id));
const secretsWhere = (organizationId: string, id: string) =>
  and(eq(mcpSecrets.organizationId, organizationId), eq(mcpSecrets.connectionId, id));

// Read raw JSON so one corrupt SQLite value cannot abort the other connections.
const connectionColumns = {
  ...getTableColumns(mcpConnections),
  config: sql<string>`${mcpConnections.config}`,
};
function readConnection(row: { id: string; config: string }) {
  try {
    const parsed = mcpConnectionSchema.safeParse(JSON.parse(row.config));
    return parsed.success && parsed.data.id === row.id ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function removeConnectionRows(tx: LocalTransaction, organizationId: string, id: string) {
  // The local database does not enforce foreign keys, so dependent rows go first.
  await tx.delete(mcpSecrets).where(secretsWhere(organizationId, id));
  await tx
    .delete(agentMcpConnections)
    .where(
      and(
        eq(agentMcpConnections.organizationId, organizationId),
        eq(agentMcpConnections.connectionId, id),
      ),
    );
  await tx.delete(mcpConnections).where(connectionWhere(organizationId, id));
}

async function attach(
  tx: LocalTransaction,
  organizationId: string,
  agentId: string,
  connectionId: string,
  now: number,
) {
  const where = and(
    eq(agentMcpConnections.organizationId, organizationId),
    eq(agentMcpConnections.agentId, agentId),
  );
  const one = and(where, eq(agentMcpConnections.connectionId, connectionId));
  if (await tx.select().from(agentMcpConnections).where(one).get()) return;
  const row = await tx.select({ total: count() }).from(agentMcpConnections).where(where).get();
  if ((row?.total ?? 0) >= maxHarnessMcpServers)
    throw new Error(`An agent can use at most ${maxHarnessMcpServers} MCP connections.`);
  await tx
    .insert(agentMcpConnections)
    .values({ organizationId, agentId, connectionId, createdAt: now });
}

export function mcpConnectionRepository(run: RunTransaction) {
  return {
    /** Every connection in the organization, oldest first. */
    list: (organizationId: string) =>
      run(async (tx) => {
        const rows = await tx
          .select(connectionColumns)
          .from(mcpConnections)
          .where(eq(mcpConnections.organizationId, organizationId))
          .orderBy(asc(mcpConnections.createdAt), asc(mcpConnections.id))
          .all();
        const uses = await tx
          .select({ agentId: agentMcpConnections.agentId, id: agentMcpConnections.connectionId })
          .from(agentMcpConnections)
          .where(eq(agentMcpConnections.organizationId, organizationId))
          .orderBy(asc(agentMcpConnections.createdAt))
          .all();
        const secrets = await tx
          .select({ id: mcpSecrets.connectionId, name: mcpSecrets.name })
          .from(mcpSecrets)
          .where(eq(mcpSecrets.organizationId, organizationId))
          .all();
        return rows.flatMap((row): StoredMcpConnection[] => {
          const connection = readConnection(row);
          return connection
            ? [
                {
                  connection,
                  secrets: secrets
                    .filter((secret) => secret.id === row.id)
                    .map((secret) => secret.name),
                  agentIds: uses.filter((use) => use.id === row.id).map((use) => use.agentId),
                  icon: row.icon,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                },
              ]
            : [];
        });
      }),
    get: (organizationId: string, id: string) =>
      run(async (tx) => {
        const row = await tx
          .select(connectionColumns)
          .from(mcpConnections)
          .where(connectionWhere(organizationId, id))
          .get();
        if (!row) return undefined;
        const connection = readConnection(row);
        return connection ? { connection, updatedAt: row.updatedAt } : undefined;
      }),
    /**
     * Save settings, secrets and optional agent access together. On create the input ID
     * is a suggestion: reserve a free ID even if an unreadable row owns the original.
     */
    save: (
      organizationId: string,
      input: McpConnectionInput,
      now: number,
      secrets: SecretChanges = {},
      options: {
        create?: boolean;
        agentId?: string;
        replaceSecrets?: boolean;
        clearIcon?: boolean;
      } = {},
    ) =>
      run(async (tx) => {
        let id = input.id;
        let total: number | undefined;
        if (options.create) {
          const rows = await tx
            .select({ id: mcpConnections.id })
            .from(mcpConnections)
            .where(eq(mcpConnections.organizationId, organizationId))
            .all();
          total = rows.length;
          const taken = new Set(rows.map((row) => row.id));
          for (let index = 2; taken.has(id); index++) id = `${input.id}-${index}`;
        }
        const connection = mcpConnectionSchema.parse({ ...input, id });
        const existing = options.create
          ? undefined
          : await tx
              .select({ id: mcpConnections.id, updatedAt: mcpConnections.updatedAt })
              .from(mcpConnections)
              .where(connectionWhere(organizationId, connection.id))
              .get();
        // Revisions only grow, even when the clock goes back.
        const revision = Math.max(now, (existing?.updatedAt ?? -1) + 1);
        if (existing)
          await tx
            .update(mcpConnections)
            .set({
              config: connection,
              updatedAt: revision,
              icon: options.clearIcon ? null : undefined,
            })
            .where(connectionWhere(organizationId, connection.id));
        else {
          total ??=
            (
              await tx
                .select({ total: count() })
                .from(mcpConnections)
                .where(eq(mcpConnections.organizationId, organizationId))
                .get()
            )?.total ?? 0;
          if (total >= maxMcpConnections)
            throw new Error(`This desktop can have at most ${maxMcpConnections} MCP connections.`);
          await tx.insert(mcpConnections).values({
            organizationId,
            id: connection.id,
            config: connection,
            createdAt: now,
            updatedAt: revision,
          });
        }
        const allowed = allowedSecrets(connection);
        for (const [name, ciphertext] of Object.entries(secrets)) {
          if (!allowed.has(name))
            throw new Error(`${connection.name} has no secret named ${name}.`);
          await writeSecret(tx, organizationId, connection.id, name, ciphertext, now);
        }
        const stored = await tx
          .select({ name: mcpSecrets.name })
          .from(mcpSecrets)
          .where(secretsWhere(organizationId, connection.id))
          .all();
        const stale = stored
          .map((row) => row.name)
          .filter(
            (name) =>
              !allowed.has(name) || (options.replaceSecrets && !Object.hasOwn(secrets, name)),
          );
        if (stale.length)
          await tx
            .delete(mcpSecrets)
            .where(
              and(secretsWhere(organizationId, connection.id), inArray(mcpSecrets.name, stale)),
            );
        if (options.agentId) await attach(tx, organizationId, options.agentId, id, now);
        return { connection, updatedAt: revision };
      }),
    delete: (organizationId: string, id: string) =>
      run((tx) => removeConnectionRows(tx, organizationId, id)),
    /** Gives a connection to an agent, or takes it away. */
    setAgent: (
      organizationId: string,
      agentId: string,
      connectionId: string,
      enabled: boolean,
      now: number,
    ) =>
      run(async (tx) => {
        if (!enabled) {
          await tx
            .delete(agentMcpConnections)
            .where(
              and(
                eq(agentMcpConnections.organizationId, organizationId),
                eq(agentMcpConnections.agentId, agentId),
                eq(agentMcpConnections.connectionId, connectionId),
              ),
            );
          return;
        }
        const connection = await tx
          .select(connectionColumns)
          .from(mcpConnections)
          .where(connectionWhere(organizationId, connectionId))
          .get();
        if (!connection || !readConnection(connection))
          throw new Error("MCP connection not found.");
        await attach(tx, organizationId, agentId, connectionId, now);
      }),
    /** The agent's connections in the form a harness session receives, in the order given. */
    forAgent: (organizationId: string, agentId: string) =>
      run(async (tx): Promise<HarnessMcpServer[]> => {
        const rows = await tx
          .select({
            id: mcpConnections.id,
            config: sql<string>`${mcpConnections.config}`,
            updatedAt: mcpConnections.updatedAt,
          })
          .from(agentMcpConnections)
          .innerJoin(
            mcpConnections,
            and(
              eq(mcpConnections.organizationId, agentMcpConnections.organizationId),
              eq(mcpConnections.id, agentMcpConnections.connectionId),
            ),
          )
          .where(
            and(
              eq(agentMcpConnections.organizationId, organizationId),
              eq(agentMcpConnections.agentId, agentId),
            ),
          )
          .orderBy(asc(agentMcpConnections.createdAt), asc(agentMcpConnections.connectionId))
          .all();
        return rows.flatMap((row) => {
          const connection = readConnection(row);
          return connection ? [harnessMcpServer(connection, row.updatedAt)] : [];
        });
      }),
    /** Encrypted values by name. */
    secrets: (organizationId: string, id: string) =>
      run(async (tx) => {
        const rows = await tx
          .select({ name: mcpSecrets.name, ciphertext: mcpSecrets.ciphertext })
          .from(mcpSecrets)
          .where(secretsWhere(organizationId, id))
          .all();
        return Object.fromEntries(rows.map((row) => [row.name, row.ciphertext]));
      }),
    /**
     * Keeps the icon the server named in its serverInfo. Not an edit: sessions don't reopen.
     */
    setIcon: (organizationId: string, id: string, revision: number, icon: string | null) =>
      run(async (tx) => {
        await tx
          .update(mcpConnections)
          .set({ icon })
          .where(and(connectionWhere(organizationId, id), eq(mcpConnections.updatedAt, revision)));
      }),
    /**
     * Token refresh keeps the revision. Explicit sign-in and sign-out reset it so sessions
     * reconnect with the new grant. The connection must still use OAuth.
     */
    setOAuthState: (
      organizationId: string,
      id: string,
      ciphertext: string | null,
      now: number,
      resetConnection = false,
    ) =>
      run(async (tx) => {
        const row = await tx
          .select()
          .from(mcpConnections)
          .where(connectionWhere(organizationId, id))
          .get();
        if (!row) throw new Error("MCP connection not found.");
        const connection = mcpConnectionSchema.parse(row.config);
        if (!allowedSecrets(connection).has(oauthStateKey))
          throw new Error(`${connection.name} does not use OAuth.`);
        await writeSecret(tx, organizationId, id, oauthStateKey, ciphertext, now);
        if (resetConnection)
          await tx
            .update(mcpConnections)
            .set({ updatedAt: Math.max(now, row.updatedAt + 1) })
            .where(connectionWhere(organizationId, id));
      }),
  };
}

async function writeSecret(
  tx: LocalTransaction,
  organizationId: string,
  connectionId: string,
  name: string,
  ciphertext: string | null,
  now: number,
) {
  const where = and(secretsWhere(organizationId, connectionId), eq(mcpSecrets.name, name));
  if (ciphertext === null) {
    await tx.delete(mcpSecrets).where(where);
    return;
  }
  await tx
    .insert(mcpSecrets)
    .values({ organizationId, connectionId, name, ciphertext, updatedAt: now })
    .onConflictDoUpdate({
      target: [mcpSecrets.organizationId, mcpSecrets.connectionId, mcpSecrets.name],
      set: { ciphertext, updatedAt: now },
    });
}
