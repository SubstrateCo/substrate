import { createActor } from "../../core/actors/provisioning/provisioning";
import { registerDevice } from "../../core/devices/repository";
import type { DatabaseExecutor } from "../../core/executor";
import { user, userAgents } from "../../schema";
import type { setupDatabase } from "../database/database";

type Fixture = ReturnType<typeof setupDatabase>;

/** Creates the actor of an agent that a test inserted directly, as `createAgent` does. */
export function insertAgentActor(
  db: DatabaseExecutor,
  input: { organizationId: string; userAgentId: string },
) {
  return createActor(db, { ...input, type: "agent" });
}

export async function ownedAgent(
  f: Fixture,
  userId = "alice",
  name = "Research",
  organizationId = f.orgA,
) {
  await f.db.update(user).set({ emailVerified: true });
  const installationId = crypto.randomUUID();
  const device = await registerDevice(f.db, userId, {
    installationId,
    name: `${userId}'s laptop`,
    platform: "win32",
  });
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId,
      organizationId,
      name,
      instructions: "",
      avatarCode: "100000",
      harness: "claude",
      // Exercise the full watch and delivery lifecycle in the shared agent-work fixtures.
      activity: "proactive",
      homeDeviceId: device.id,
    })
    .returning();
  const actor = await insertAgentActor(f.db, { organizationId, userAgentId: agent!.id });
  return {
    agentId: agent!.id,
    actorId: actor.entityId,
    device,
    identity: { userId, organizationId, installationId },
  };
}
