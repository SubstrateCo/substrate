import { ensureUserAgentActor } from "../../core/actors/provisioning/provisioning";
import { registerDevice } from "../../core/devices/repository";
import { user, userAgents } from "../../schema";
import type { setupDatabase } from "../database/database";

type Fixture = ReturnType<typeof setupDatabase>;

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
      homeDeviceId: device.id,
    })
    .returning();
  const actor = await ensureUserAgentActor(f.db, {
    organizationId,
    userId,
    userAgentId: agent!.id,
  });
  return {
    agentId: agent!.id,
    actorId: actor.entityId,
    device,
    identity: { userId, organizationId, installationId },
  };
}
