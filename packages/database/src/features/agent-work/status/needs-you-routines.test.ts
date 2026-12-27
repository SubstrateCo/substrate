import { agentRoutines, userAgents } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { createRoutine, updateRoutine } from "../routines/routines";
import { queryNeedsYou } from "./needs-you";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();

test("Needs you includes only the owner's current, unapproved, unended routines in this workspace", async () => {
  const x = await hostFixture(f);
  const create = (name: string, author: "agent" | "owner" = "agent") =>
    x.run((db) =>
      createRoutine(
        db,
        x.owner,
        x.agent.agentId,
        {
          name,
          prompt: "Summarize the day.",
          cron: "0 9 * * *",
          timezone: "UTC",
          enabled: true,
          destination: null,
        },
        author,
      ),
    );
  const pending = await create("Pending");
  await create("Approved", "owner");
  const expired = await create("Expired");
  const exhausted = await create("Exhausted");
  await f.db
    .update(agentRoutines)
    .set({ approvedRevision: null })
    .where(inArray(agentRoutines.id, [pending.id, expired.id, exhausted.id]));
  await f.db
    .update(agentRoutines)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(agentRoutines.id, expired.id));
  await f.db
    .update(agentRoutines)
    .set({ maxRuns: 1, runsStarted: 1 })
    .where(eq(agentRoutines.id, exhausted.id));
  const list = await queryNeedsYou(f.db, x.owner);
  expect(list.routines?.map((entry) => entry.routine.id)).toEqual([pending.id]);
  expect(list.routines?.[0]).toMatchObject({
    agent: { name: "Research" },
    routine: { revision: 1, approvedRevision: null, prompt: "Summarize the day." },
  });
  expect((await queryNeedsYou(f.db, { userId: "bob", organizationId: f.orgA })).routines).toEqual(
    [],
  );
  expect((await queryNeedsYou(f.db, { userId: "alice", organizationId: f.orgB })).routines).toEqual(
    [],
  );
  const owner = await ownerAgentWork(f.db, x.owner);
  await owner.approveRoutine(pending.id, 1);
  expect((await queryNeedsYou(f.db, x.owner)).routines).toEqual([]);
  await x.run((db) => updateRoutine(db, pending, { prompt: "Review the launch." }, "agent"));
  expect((await queryNeedsYou(f.db, x.owner)).routines).toEqual([]);
  await f.db
    .update(agentRoutines)
    .set({ approvedRevision: null })
    .where(eq(agentRoutines.id, pending.id));
  expect((await queryNeedsYou(f.db, x.owner)).routines?.map((entry) => entry.routine.id)).toEqual([
    pending.id,
  ]);
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, x.agent.agentId));
  expect((await queryNeedsYou(f.db, x.owner)).routines).toEqual([]);
});
