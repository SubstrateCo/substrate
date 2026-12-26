import { createActor } from "../../core/actors/provisioning/provisioning";
import { registerDevice } from "../../core/devices/repository";
import type { DatabaseExecutor } from "../../core/executor";
import { userAgents } from "../../schema";
import type { setupDatabase } from "../database/database";

type Fixture = ReturnType<typeof setupDatabase>;

/** Creates the actor of an agent that a test inserted directly, as `createAgent` does. */
export function insertAgentActor(
  db: DatabaseExecutor,
  input: { organizationId: string; userAgentId: string },
) {
  return createActor(db, { ...input, type: "agent" });
}

/** Insert the agent and its actor without changing the owner's account. */
export async function agentIdentity(
  f: Fixture,
  values: Partial<
    Pick<
      typeof userAgents.$inferInsert,
      | "userId"
      | "organizationId"
      | "name"
      | "instructions"
      | "harness"
      | "homeDeviceId"
      | "model"
      | "memoryModel"
    >
  > = {},
) {
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Research",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
      ...values,
    })
    .returning();
  const actor = await insertAgentActor(f.db, {
    organizationId: agent!.organizationId,
    userAgentId: agent!.id,
  });
  return { agentId: agent!.id, actor };
}

export async function ownedAgent(
  f: Fixture,
  userId = "alice",
  name = "Research",
  organizationId = f.orgA,
  options: { installationId?: string; harness?: typeof userAgents.$inferInsert.harness } = {},
) {
  const installationId = options.installationId ?? crypto.randomUUID();
  const device = await registerDevice(f.db, userId, {
    installationId,
    name: `${userId}'s laptop`,
    platform: "win32",
  });
  const { agentId, actor } = await agentIdentity(f, {
    userId,
    organizationId,
    name,
    harness: options.harness ?? "claude",
    homeDeviceId: device.id,
  });
  return {
    agentId,
    actor,
    actorId: actor.entityId,
    device,
    identity: { userId, organizationId, installationId },
  };
}
