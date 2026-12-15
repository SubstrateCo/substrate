import type { RealtimeHint } from "@substrate/contracts/realtime";

import { connectionRepository } from "../../core/connections/repository";
import { commit } from "../../core/effects";
import { member } from "../../core/organizations/schema";
import { RepositoryContext } from "../../core/repository-context";
import { createRepositories } from "../../repositories";
import { agentRequests } from "../../schema";
import { agentWorkFixture } from "../../testing/agent-work/agent-work";
import { requestRow } from "../../testing/agent-work/attention";
import { setupDatabase } from "../../testing/database/database";
import { recordActivity } from "../activity/activity";
import { createRoutine } from "../agent-work/routines/routines";
import { notify } from "../notifications/effects";
import { invitationRefreshHints } from "../realtime/routing";
import { taskRepository } from "../tasks/repository";
import { focusSources, type FocusSource } from "./summary";
import { expect, test } from "bun:test";

const f = setupDatabase();

/** One write that changes a Focus row, and the person whose Focus it changes. */
type Scenario = () => Promise<{ hints: RealtimeHint[]; userId: string; organizationId: string }>;

async function bobsTask() {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  return alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: f.bob,
  });
}

/** Each source of Focus rows, by `focusSources`; the type makes a new source need a scenario. */
const scenarios: Record<FocusSource, Scenario> = {
  "access-request": async () => {
    const alice = await f.forSession("alice");
    const bob = await f.forSession("bob");
    const { result: project } = await alice.projects.create({ name: "Restricted" });
    const { hints } = await bob.accessRequests.request({
      recordId: project.entityId,
      level: "view",
      reason: "Review the launch.",
    });
    return { hints, userId: "alice", organizationId: f.orgA };
  },
  "direct-notification": async () => {
    const task = await bobsTask();
    const { hints } = await commit(f.db, (tx) =>
      notify(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
        [{ kind: "mention", recipients: [{ actorEntityId: f.bob }] }],
        { entityId: task.entityId, eventKey: crypto.randomUUID() },
      ),
    );
    return { hints, userId: "bob", organizationId: f.orgA };
  },
  "due-task": async () => {
    const task = await bobsTask();
    const { hints } = await commit(f.db, (tx) =>
      taskRepository(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      ).update(task.entityId, { dueDate: "2026-01-01" }),
    );
    return { hints, userId: "bob", organizationId: f.orgA };
  },
  "overdue-deal": async () => {
    const alice = f.forActor(f.alice);
    const stages = await alice.crm.ensurePipeline();
    const company = await alice.companies.createCompany({ name: "Customer" });
    const deal = await alice.crm.createDeal({
      title: "Renewal",
      companyEntityId: company.entityId,
      stageId: stages[0]!.id,
    });
    await alice.crm.assignOwner(deal.entityId, {
      ownerActorEntityId: f.bob,
      expectedOwnerActorEntityId: f.alice,
      expectedVersion: deal.version,
      accessDecision: "keep_restricted",
    });
    // Alice moves Bob's deal's expected close.
    const { hints } = await commit(f.db, (tx) =>
      recordActivity(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
        {
          entityId: deal.entityId,
          action: "updated",
          changedFields: ["expectedCloseDate"],
        },
      ),
    );
    return { hints, userId: "bob", organizationId: f.orgA };
  },
  "connection-request": async () => {
    // Bob asks to connect Org B; Org B's admin sees the request in Focus.
    await f.db
      .insert(member)
      .values({ id: "bob-b", userId: "bob", organizationId: f.orgB, role: "member" });
    const invite = await connectionRepository(f.db, {
      userId: "alice",
      organizationId: f.orgA,
    }).invite("bob@example.com");
    const bob = await createRepositories(f.db).forSession({
      userId: "bob",
      organizationId: f.orgB,
    });
    const { hints } = await bob.sharing.accept(invite.id);
    return { hints, userId: "outsider", organizationId: f.orgB };
  },
  "agent-needs-you": async () => {
    const x = await agentWorkFixture(f);
    const [request] = await f.db
      .insert(agentRequests)
      .values(requestRow(x.agent, "focus-hints"))
      .returning();
    const owner = await createRepositories(f.db).forSession(x.owner);
    const { hints } = await owner.agentWork.respondToRequest(request!.id, {
      type: "approval",
      optionId: "deny",
    });
    return { hints, userId: "alice", organizationId: f.orgA };
  },
  "routine-approval": async () => {
    const x = await agentWorkFixture(f);
    const { hints } = await commit(f.db, (tx) =>
      createRoutine(
        tx,
        x.owner,
        x.agent.agentId,
        {
          name: "Digest",
          prompt: "Summarize the day.",
          cron: "0 9 * * *",
          timezone: "UTC",
          enabled: true,
          destination: null,
        },
        "agent",
      ),
    );
    return { hints, userId: "alice", organizationId: f.orgA };
  },
  "workspace-invitation": async () => ({
    hints: await invitationRefreshHints(f.db, f.orgA, "outside@example.com"),
    userId: "outsider",
    organizationId: f.orgA,
  }),
};

for (const [source, scenario] of Object.entries(scenarios)) {
  test(`a ${source} change tells its person in every workspace they have open`, async () => {
    await f.verifyEmails();
    const { hints, userId, organizationId } = await scenario();
    const domain = Object.entries(focusSources).find(([name]) => name === source)?.[1];
    const audience = ["user", userId];
    // Organization hints name no workspace: the invited person is not a member yet.
    const expected =
      domain === "organization"
        ? { audience, domain }
        : { audience, domain, workOrganizationId: organizationId };
    expect(hints).toContainEqual(expect.objectContaining(expected));
  });
}
