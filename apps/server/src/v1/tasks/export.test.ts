import { AppDisabledError } from "@substrate/database";

import { exportChunks } from "../../shared/export/export";
import { scopeFixture } from "../../test-support";
import { exportProject } from "./export";
import { expect, mock, test } from "bun:test";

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

test("project export maps records and CSV rows and pages from the last task cursor", async () => {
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
      description: "Check the release notes and customer updates.",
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
      description: task.description,
      status: "not_started",
      priority: "none",
      assigneeActorEntityId: null,
      assigneeName: null,
      dueDate: "2026-12-01",
      updatedAt,
    })),
  ]);
  expect(exportPage.mock.calls).toEqual([[project.entityId, rows[99]!.task.entityId]]);
  async function* savedRecords() {
    yield* records;
  }
  const csv = (await Array.fromAsync(exportChunks(savedRecords(), result.data.columns, "csv")))
    .join("")
    .trim()
    .split("\r\n");
  expect(csv[0]).toMatch(/^"recordType","entityId","projectEntityId"/);
  expect(csv[1]).toMatch(new RegExp(`^"project","${project.entityId}",`));
  expect(csv[1]).toContain('"Launch"');
  expect(csv[2]).toMatch(new RegExp(`^"task","${rows[0]!.task.entityId}","${project.entityId}"`));
  expect(csv[2]).toContain('"Check the release notes and customer updates."');
  expect(csv).toHaveLength(103);
});
