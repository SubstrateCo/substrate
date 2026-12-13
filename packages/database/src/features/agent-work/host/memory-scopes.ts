import type { HostReconcileInput } from "@substrate/contracts/agent-work/control";

import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { agentRoutines } from "../routines/routines.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

/** Only the home device may confirm that one of its owner's memory scopes was deleted. */
export async function removedMemoryScopes(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  scopes: NonNullable<HostReconcileInput["memoryScopes"]>,
) {
  if (!scopes.length) return [];
  const agents = await db
    .select({ id: userAgents.id })
    .from(userAgents)
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.organizationId, identity.organizationId),
        eq(userAgents.homeDeviceId, identity.deviceId),
        isNull(userAgents.deletedAt),
        inArray(
          userAgents.id,
          scopes.map((scope) => scope.userAgentId),
        ),
      ),
    );
  const homed = new Set(agents.map((agent) => agent.id));
  const candidates = scopes.filter((scope) => homed.has(scope.userAgentId));
  const existing = new Set<string>();
  for (const [kind, table] of [
    ["routine", agentRoutines],
    ["subscription", agentSubscriptions],
  ] as const) {
    const ids = candidates.filter((scope) => scope.kind === kind).map((scope) => scope.id);
    if (!ids.length) continue;
    const rows = await db
      .select({ id: table.id, userAgentId: table.userAgentId })
      .from(table)
      .where(
        and(
          eq(table.organizationId, identity.organizationId),
          inArray(table.userAgentId, [...homed]),
          inArray(table.id, ids),
        ),
      );
    for (const row of rows) existing.add(`${row.userAgentId}/${kind}/${row.id}`);
  }
  return candidates.filter(
    (scope) => !existing.has(`${scope.userAgentId}/${scope.kind}/${scope.id}`),
  );
}
