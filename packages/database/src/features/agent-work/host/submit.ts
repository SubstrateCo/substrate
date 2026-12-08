import { actors } from "../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { AccessDeniedError } from "../../../errors";
import { admit } from "../admission/admission";
import { agentSessions } from "../queue/sessions.schema";
import { and, eq, isNull } from "drizzle-orm";

export async function submitReflect(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: { userAgentId: string; through: string },
  now = new Date(),
) {
  const [agent] = await db
    .select({
      organizationId: actors.organizationId,
      userAgentId: userAgents.id,
      agentActorEntityId: actors.entityId,
      ownerUserId: userAgents.userId,
    })
    .from(userAgents)
    .innerJoin(
      actors,
      and(
        eq(actors.userAgentId, userAgents.id),
        eq(actors.organizationId, userAgents.organizationId),
      ),
    )
    .where(
      and(
        eq(userAgents.id, input.userAgentId),
        eq(userAgents.userId, identity.userId),
        eq(actors.organizationId, identity.organizationId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        harnessAgent,
      ),
    );
  if (!agent) throw new AccessDeniedError();
  const { items, hints } = await admit(
    db,
    [
      {
        type: "reflect",
        agent,
        deviceId: identity.deviceId,
        through: input.through,
      },
    ],
    now,
  );
  for (const hint of hints) effectsFor(db).hint(hint);
  return { created: items.length > 0 };
}

export async function submitEpoch(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: { sessionId: string; fromEpoch: number; body: string },
  now = new Date(),
) {
  const [session] = await db
    .select()
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.id, input.sessionId),
        eq(agentSessions.organizationId, identity.organizationId),
        eq(agentSessions.ownerUserId, identity.userId),
      ),
    );
  if (!session) throw new AccessDeniedError();
  const { items, hints } = await admit(
    db,
    [
      {
        type: "host",
        source: "epoch",
        deviceId: identity.deviceId,
        session,
        fromEpoch: input.fromEpoch,
        body: input.body,
      },
    ],
    now,
  );
  for (const hint of hints) effectsFor(db).hint(hint);
  return { created: items.length > 0 };
}
