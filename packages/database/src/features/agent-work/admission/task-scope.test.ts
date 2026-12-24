import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { member } from "../../../core/organizations/schema";
import { entityGrants } from "../../../core/permissions/schema";
import { readableCondition } from "../../../core/permissions/visibility";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { agentSessions } from "../queue/sessions.schema";
import { currentTaskScope } from "./task-scope";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

for (const authority of [
  "grant",
  "owner disabled",
  "owner deleted",
  "membership",
  "agent disabled",
  "agent deleted",
  "agent switched off",
  "agent removed",
  "agent tasks app",
  "container",
  "task",
  "app",
] as const)
  test(`task scope matches record visibility after losing ${authority} without unassignment`, async () => {
    const x = await hostFixture(f);
    const alice = f.forActor(f.alice);
    const project =
      authority === "grant"
        ? await alice.projects.create({ name: "Authority" })
        : await f
            .forActor(f.bob)
            .projects.create({ name: "Authority", audience: "workspace_edit" });
    const task = await alice.tasks.create({
      projectEntityId: project.entityId,
      title: "Still assigned",
      assigneeActorEntityId: x.agent.actorId,
    });
    const access = () =>
      f.db
        .select({
          taskScope: currentTaskScope(agentSessions.id),
          readable: readableCondition(
            {
              organizationId: f.orgA,
              actorEntityId: x.agent.actorId,
              disabledApps: userAgents.disabledApps,
            },
            sql`${task.entityId}::uuid`,
            "view",
            "task",
          ),
        })
        .from(agentSessions)
        .innerJoin(userAgents, eq(userAgents.id, agentSessions.userAgentId))
        .where(eq(agentSessions.key, `task:${task.entityId}`));
    expect(await access()).toEqual([{ taskScope: true, readable: true }]);

    switch (authority) {
      case "grant":
        await f.db
          .delete(entityGrants)
          .where(
            and(
              eq(entityGrants.entityId, project.entityId),
              eq(entityGrants.actorEntityId, f.alice),
            ),
          );
        break;
      case "owner disabled":
      case "agent disabled":
        await f.db
          .update(actors)
          .set({ disabledAt: new Date() })
          .where(eq(actors.entityId, authority === "owner disabled" ? f.alice : x.agent.actorId));
        break;
      case "owner deleted":
      case "agent deleted":
      case "container":
      case "task": {
        const id = {
          "owner deleted": f.alice,
          "agent deleted": x.agent.actorId,
          container: project.entityId,
          task: task.entityId,
        }[authority];
        await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, id));
        break;
      }
      case "membership":
        await f.db
          .delete(member)
          .where(and(eq(member.organizationId, f.orgA), eq(member.userId, "alice")));
        break;
      case "agent switched off":
        await f.db
          .update(userAgents)
          .set({ enabled: false })
          .where(eq(userAgents.id, x.agent.agentId));
        break;
      case "agent removed":
        await f.db
          .update(userAgents)
          .set({ deletedAt: new Date() })
          .where(eq(userAgents.id, x.agent.agentId));
        break;
      case "agent tasks app":
        await f.db
          .update(userAgents)
          .set({ disabledApps: ["tasks"] })
          .where(eq(userAgents.id, x.agent.agentId));
        break;
      case "app":
        await f.db
          .update(organizationApps)
          .set({ enabled: false })
          .where(
            and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")),
          );
        break;
    }

    expect(await access()).toEqual([{ taskScope: false, readable: false }]);
    expect(
      await f.db
        .select({ responsible: entities.responsibleActorEntityId })
        .from(entities)
        .where(eq(entities.entityId, task.entityId)),
    ).toEqual([{ responsible: x.agent.actorId }]);
  });
