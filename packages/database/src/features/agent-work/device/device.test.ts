import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { homedAgentIds } from "./device";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("homed agent IDs use a direct actor join scoped to owner, organization and home device", async () => {
  const agent = await ownedAgent(f);
  const query = homedAgentIds(f.db, agent.identity, agent.device.id);
  expect(query.toSQL().sql).toStartWith(
    'select "user_agents"."id" from "user_agents" inner join "actors"',
  );
  expect(await query).toEqual([{ id: agent.agentId }]);
  expect(await homedAgentIds(f.db, { ...agent.identity, userId: "bob" }, agent.device.id)).toEqual(
    [],
  );
  expect(
    await homedAgentIds(f.db, { ...agent.identity, organizationId: f.orgB }, agent.device.id),
  ).toEqual([]);
  expect(await homedAgentIds(f.db, agent.identity, crypto.randomUUID())).toEqual([]);
});

for (const inactive of ["disabled_agent", "deleted_agent", "disabled_actor"] as const) {
  test(`homed agent IDs exclude an otherwise matching ${inactive}`, async () => {
    const agent = await ownedAgent(f);
    expect(await homedAgentIds(f.db, agent.identity, agent.device.id)).toEqual([
      { id: agent.agentId },
    ]);
    if (inactive === "disabled_actor")
      await f.db
        .update(actors)
        .set({ disabledAt: new Date() })
        .where(eq(actors.entityId, agent.actorId));
    else
      await f.db
        .update(userAgents)
        .set(inactive === "disabled_agent" ? { enabled: false } : { deletedAt: new Date() })
        .where(eq(userAgents.id, agent.agentId));
    expect(await homedAgentIds(f.db, agent.identity, agent.device.id)).toEqual([]);
  });
}
