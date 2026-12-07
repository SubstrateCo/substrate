import { member, organization } from "../../core/organizations/schema";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { createAgentRepository } from "./repository";
import { expect, test } from "bun:test";
import { inArray } from "drizzle-orm";

const f = setupDatabase();
const agent = {
  name: "Helper",
  instructions: "",
  harness: "opencode" as const,
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  maxConcurrentTurns: 3,
};

test("the catalog names each agent's workspace and still reads in 2 statements", async () => {
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  await createAgentRepository(f.db, "alice", undefined, f.orgA).saveAgent(agent);
  await createAgentRepository(f.db, "alice", undefined, f.orgB).saveAgent(agent);
  const measured = await measureDatabaseWork(() =>
    createAgentRepository(f.db, "alice").list({ allOrganizations: true }),
  );
  // Before the workspace names: 2. The agents with their home device and workspace name, then
  // their trigger settings.
  expect(measured.statements).toBe(2);
  const names = await f.db
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(inArray(organization.id, [f.orgA, f.orgB]));
  expect(measured.result.organizations).toHaveLength(2);
  expect(measured.result.organizations).toEqual(expect.arrayContaining(names));
  expect(measured.result.agents.map((entry) => entry.organizationId).sort()).toEqual(
    [f.orgA, f.orgB].sort(),
  );
});
