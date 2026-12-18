import type { AgentView, UpdateAgentValues } from "@substrate/contracts/agents";
import {
  externalKeyPrefix,
  externalKeyStartLength,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { apikey } from "../../../core/authentication/api-keys.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { recordQueries } from "../../../testing/queries";
import { createAgentRepository } from "../../agents/repository";
import { externalAssistantRepositories } from "./committed";
import {
  createExternalAssistantRepository,
  hashExternalKey,
  type CreatedExternalKey,
} from "./repository";
import { expect } from "bun:test";
import { eq } from "drizzle-orm";

/** An external agent's view, or the test fails. */
export function externalView(view: AgentView): ExternalAssistantConfiguration {
  if (view.kind !== "external") throw new Error(`Agent ${view.id} is not external.`);
  return view;
}

/**
 * The owner's settings of their assistants in one workspace, as the server runs them: the
 * assistants' connection actions, and the agents' own list, update and removal.
 */
export function assistantSettings(db: DatabaseExecutor, userId: string, organizationId: string) {
  const agents = createAgentRepository(db, userId, undefined, organizationId);
  return {
    ...createExternalAssistantRepository(db, userId, organizationId),
    list: async () =>
      (await agents.list()).agents.flatMap((agent) => (agent.kind === "external" ? [agent] : [])),
    update: async (input: UpdateAgentValues) => externalView(await agents.updateAgent(input)),
    remove: (id: string) => agents.deleteAgent(id),
  };
}

const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * A key row as the Better Auth API-key plugin creates it for an assistant, without the server:
 * the database package cannot import the auth instance. The server tests use the plugin itself,
 * and one of them proves that `hashExternalKey` is the plugin's hash.
 */
export async function createPluginKey(
  db: DatabaseExecutor,
  userId: string,
  assistantId: string,
  values: Partial<typeof apikey.$inferInsert> = {},
): Promise<CreatedExternalKey> {
  const body = Array.from(crypto.getRandomValues(new Uint8Array(64)), (byte) => letters[byte % 52]);
  const key = `${externalKeyPrefix}${body.join("")}`;
  const now = new Date();
  const [row] = await db
    .insert(apikey)
    .values({
      id: crypto.randomUUID(),
      referenceId: userId,
      prefix: externalKeyPrefix,
      start: key.slice(0, externalKeyStartLength),
      key: hashExternalKey(key),
      metadata: JSON.stringify({ assistantId }),
      createdAt: now,
      updatedAt: now,
      ...values,
    })
    .returning({ id: apikey.id });
  return { id: row!.id, key };
}

/**
 * The work budget of one authentication, for either credential kind: the first call is one read
 * and the guarded `last_seen_at` update and reports first contact; a call within the minute is
 * one read and writes nothing; a call after a minute is the read and the update again.
 */
export async function expectAuthenticationBudget(
  db: DatabaseExecutor,
  assistantId: string,
  authenticate: (db: DatabaseExecutor) => Promise<{ firstContact: boolean } | null>,
) {
  const lastSeen = async () =>
    (
      await db
        .select({ at: externalAssistants.lastSeenAt })
        .from(externalAssistants)
        .where(eq(externalAssistants.userAgentId, assistantId))
    )[0]!.at;
  const measured = async () => {
    const recorded = recordQueries();
    const assistant = await authenticate(recorded.db);
    return { firstContact: assistant?.firstContact, statements: recorded.queries.length };
  };
  expect(await lastSeen()).toBeNull();
  expect(await measured()).toEqual({ firstContact: true, statements: 2 });
  const seen = await lastSeen();
  expect(seen).toBeInstanceOf(Date);
  expect(await measured()).toEqual({ firstContact: false, statements: 1 });
  expect(await lastSeen()).toEqual(seen);
  const old = new Date(Date.now() - 120_000);
  await db
    .update(externalAssistants)
    .set({ lastSeenAt: old })
    .where(eq(externalAssistants.userAgentId, assistantId));
  expect(await measured()).toEqual({ firstContact: false, statements: 2 });
  expect((await lastSeen())!.getTime()).toBeGreaterThan(old.getTime());
}

/** Issues a key to the owner's assistant as the settings service does, and returns it. */
export async function issueTestKey(
  db: DatabaseExecutor,
  owner: { userId: string; organizationId: string },
  assistantId: string,
) {
  const created = await createPluginKey(db, owner.userId, assistantId);
  const { result } = await externalAssistantRepositories(db)(
    owner.userId,
    owner.organizationId,
  ).bindKey(assistantId, created);
  return result;
}
