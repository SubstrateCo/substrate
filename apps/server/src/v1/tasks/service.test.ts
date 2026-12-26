import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";
import { AppDisabledError } from "@substrate/database";

import { entityGrants } from "../../../../../packages/database/src/core/permissions/schema";
import { createRepositories } from "../../../../../packages/database/src/repositories";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { sessionFixture } from "../../auth/test-support";
import { committedMutation, createCommittedPublisher } from "../../shared/committed";
import { createTestEndpoints, createTestScopes, scopeFixture } from "../../test-support";
import { exportProject } from "./export";
import { createTasksRoutes } from "./routes";
import { mutateTasks } from "./service";
import { expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const noopMutate = committedMutation(async (committed) => committed.result);

function routesFor(
  repositories: ReturnType<typeof scopeFixture>["repositories"],
  organizationId = f.orgA,
  userId = "alice",
) {
  const base = sessionFixture({ organizationId });
  const session = {
    ...base,
    user: { ...base.user, id: userId },
    session: { ...base.session, userId },
  };
  const scopes = createTestScopes({
    api: {
      getSession: async () => session,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: { forSession: async () => repositories },
  });
  return createTasksRoutes(createTestEndpoints(scopes));
}

test("project creation exposes the selected audience and the reader's effective level", async () => {
  await f.verifyEmails();
  const scope = async (userId: string) => ({
    ...scopeFixture(),
    userId,
    organizationId: f.orgA,
    repositories: await f.forSession(userId),
  });
  const aliceScope = await scope("alice");
  const created = await noopMutate(() =>
    mutateTasks(aliceScope, {
      action: "createProject",
      organizationId: f.orgA,
      name: "Launch",
      audience: "workspace_edit",
    }),
  );
  if (!created.success) throw new Error(created.error.message);
  const bobRoutes = routesFor(await f.forSession("bob"), f.orgA, "bob");
  const response = await bobRoutes.request(
    `/project?organizationId=${f.orgA}&projectEntityId=${created.data.id}`,
  );
  expect(await response.json()).toMatchObject({
    success: true,
    data: { project: { audience: "workspace_edit" }, level: "edit" },
  });
});

test("human create with a discussion reference uses the same thread without opening a second conversation", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Bugs" });
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "bugs" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Address parsing bug");
  const identity = { userId: "alice", organizationId: f.orgA };
  const scope = {
    ...scopeFixture(),
    ...identity,
    repositories: await createRepositories(f.db).forSession(identity),
  };
  const result = await noopMutate(() =>
    mutateTasks(scope, {
      action: "createTask",
      organizationId: f.orgA,
      projectEntityId: project.entityId,
      title: "Fix address parsing",
      sourceMessageId: root.id,
      useSourceThreadAsDiscussion: true,
      requestId: crypto.randomUUID(),
    }),
  );
  expect(result.success).toBe(true);
  if (!result.success) throw new Error("Expected task creation to succeed");
  expect(await scope.repositories.context.findDiscussion(result.data.id)).toMatchObject({
    kind: "thread",
    conversationId: channel.id,
    threadId: root.id,
  });
});

test("project detail hides persistence failures behind the scoped detail read", async () => {
  const scope = scopeFixture();
  const projectEntityId = crypto.randomUUID();
  const getDetail = mock(async () => {
    throw new Error("private persistence failure");
  });
  const routes = routesFor(
    { ...scope.repositories, projects: { ...scope.repositories.projects, getDetail } },
    scope.organizationId,
  );
  const response = await routes.request(
    `/project?organizationId=${scope.organizationId}&projectEntityId=${projectEntityId}`,
  );
  expect(await response.json()).toEqual({
    success: false,
    error: { code: "INTERNAL_ERROR", message: "The operation is unavailable. Please try again." },
  });
  expect(getDetail).toHaveBeenCalledWith(projectEntityId);
});

test("the task read returns the description only to readers of its project", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Described" });
  const description = "d".repeat(2000);
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Described",
    description,
  });
  const read = async (userId: string) => {
    const identity = { userId, organizationId: f.orgA };
    const routes = routesFor(await createRepositories(f.db).forSession(identity), f.orgA, userId);
    const response = await routes.request(
      `/task?organizationId=${f.orgA}&taskEntityId=${task.entityId}`,
    );
    return response.json();
  };
  expect(await read("alice")).toEqual({ success: true, data: { description } });
  expect(await read("bob")).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
});

test("sharing checks the project type without a project read, publishes hints, and hides tasks as not found", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Child" });
  const { db, queries } = recordQueries();
  const identity = { userId: "alice", organizationId: f.orgA };
  const scope = {
    ...scopeFixture(),
    ...identity,
    repositories: await createRepositories(db).forSession(identity),
  };
  const publish = mock(async (_hints: RealtimeHint[]) => {});
  const mutate = committedMutation(
    createCommittedPublisher({
      publish,
      sharingMail: { trigger: () => {} },
      wakes: { trigger: () => {} },
      threadDecisions: { wake: () => {} },
      push: { trigger: () => {}, queueAgentWork: () => {} },
      routines: { wake: () => {} },
      analytics: { track: () => {} },
    }),
  );
  const share = (projectEntityId: string) =>
    mutate(() =>
      mutateTasks(scope, {
        organizationId: f.orgA,
        action: "share",
        projectEntityId,
        actorEntityId: f.bob,
        level: "edit",
      }),
    );
  queries.length = 0;
  expect(await share(project.entityId)).toEqual({ success: true, data: { id: project.entityId } });
  const readsProjects = /\b(?:from|join)\s+(?:"[^"]+"\.)?"projects"/i;
  expect(queries.filter((query) => readsProjects.test(query))).toEqual([]);
  expect(publish).toHaveBeenCalledWith(
    expect.arrayContaining([{ audience: realtimeKeys.actor(f.orgA, f.bob), domain: "access" }]),
    expect.objectContaining({ id: expect.any(String) }),
  );
  expect(await f.accessLevel(f.bob, project.entityId)).toBe("edit");
  expect(await share(task.entityId)).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  expect(
    await f.db.select().from(entityGrants).where(eq(entityGrants.entityId, task.entityId)),
  ).toEqual([]);
});

test("project export fails inside serviceResult when export startup throws", async () => {
  const scope = scopeFixture();
  const projectEntityId = crypto.randomUUID();
  scope.repositories = {
    ...scope.repositories,
    projects: {
      ...scope.repositories.projects,
      exportStart: async () => {
        throw new AppDisabledError();
      },
    },
  };
  expect(
    await exportProject(scope, {
      organizationId: scope.organizationId,
      projectEntityId,
      format: "csv",
    }),
  ).toMatchObject({ success: false, error: { code: "APP_DISABLED" } });
});

test("project export consumes startup records and pages from the last task cursor", async () => {
  const scope = scopeFixture();
  const project = {
    entityId: crypto.randomUUID(),
    organizationId: scope.organizationId,
    entityType: "project" as const,
    audience: "private" as const,
    name: "Launch",
    description: "Plan",
    taskLabels: [],
    image: null,
    archivedAt: null,
    archivedByActorEntityId: null,
  };
  const updatedAt = new Date("2026-11-22T12:34:56.123Z");
  const rows = Array.from({ length: 101 }, (_, index) => ({
    task: {
      entityId: crypto.randomUUID(),
      organizationId: scope.organizationId,
      entityType: "task" as const,
      projectEntityId: project.entityId,
      parentTaskEntityId: null,
      title: `Task ${index}`,
      description: "",
      status: "not_started" as const,
      priority: "none" as const,
      assigneeActorEntityId: null,
      dueDate: "2026-12-01",
      labelIds: [],
      sourceThreadDiscussion: false,
    },
    assignee: null,
    labels: [],
    projectName: project.name,
    updatedAt,
    cursorUpdatedAt: updatedAt.toISOString(),
    archivedAt: null,
  }));
  const exportStart = mock(async () => ({ project, firstPage: rows.slice(0, 100) }));
  const exportPage = mock(async (_projectEntityId: string, _afterEntityId?: string) =>
    rows.slice(100),
  );
  scope.repositories = {
    ...scope.repositories,
    projects: { ...scope.repositories.projects, exportStart },
    tasks: { ...scope.repositories.tasks, exportPage },
  };
  const result = await exportProject(scope, {
    organizationId: scope.organizationId,
    projectEntityId: project.entityId,
    format: "csv",
  });
  expect(exportStart).toHaveBeenCalledWith(project.entityId);
  expect(exportPage).not.toHaveBeenCalled();
  if (!result.success) throw new Error("Expected export stream");
  const records = await Array.fromAsync(result.data.records);
  expect(records).toEqual([
    { recordType: "project", entityId: project.entityId, name: "Launch", description: "Plan" },
    ...rows.map(({ task, updatedAt }) => ({
      recordType: "task",
      entityId: task.entityId,
      projectEntityId: project.entityId,
      parentTaskEntityId: null,
      title: task.title,
      description: "",
      status: "not_started",
      priority: "none",
      assigneeActorEntityId: null,
      assigneeName: null,
      dueDate: "2026-12-01",
      updatedAt,
    })),
  ]);
  expect(exportPage.mock.calls).toEqual([[project.entityId, rows[99]!.task.entityId]]);
});

test("project export starts and consumes a short page with one database query", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Export" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "First" });
  const { db, queries } = recordQueries();
  const identity = { userId: "alice", organizationId: f.orgA };
  const scope = {
    ...scopeFixture(),
    ...identity,
    repositories: await createRepositories(db).forSession(identity),
  };
  queries.length = 0;
  const result = await exportProject(scope, {
    organizationId: f.orgA,
    projectEntityId: project.entityId,
    format: "json",
  });
  expect(queries).toHaveLength(1);
  if (!result.success) throw new Error("Expected export stream");
  const records = await Array.fromAsync(result.data.records);
  expect(records).toMatchObject([
    { recordType: "project", entityId: project.entityId, name: "Export" },
    { recordType: "task", entityId: task.entityId, title: "First", assigneeName: null },
  ]);
  expect(queries).toHaveLength(1);
});
