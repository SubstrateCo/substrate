import type { ProjectExport } from "@substrate/contracts/tasks/input";

import type { ExportRecord } from "../../shared/export/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import { Effect, Option, Stream } from "effect";

export function exportProject(scope: WorkspaceScope, input: ProjectExport) {
  return serviceResult(async () => {
    const { project, firstPage } = await scope.repositories.projects.exportStart(
      input.projectEntityId,
    );
    const columns = [
      "recordType",
      "entityId",
      "projectEntityId",
      "parentTaskEntityId",
      "name",
      "title",
      "description",
      "status",
      "priority",
      "assigneeActorEntityId",
      "assigneeName",
      "dueDate",
      "updatedAt",
    ];
    async function* records(): AsyncGenerator<ExportRecord> {
      yield {
        recordType: "project",
        entityId: project.entityId,
        name: project.name,
        description: project.description,
      };
      const seen = new Set<string>();
      const pages = Stream.paginate<string | undefined, (typeof firstPage)[number], unknown>(
        undefined,
        Effect.fnUntraced(function* (afterEntityId: string | undefined) {
          const rows =
            afterEntityId === undefined
              ? firstPage
              : yield* Effect.tryPromise({
                  try: () => scope.repositories.tasks.exportPage(project.entityId, afterEntityId),
                  catch: (error) => error,
                });
          if (rows.length < 100) return [rows, Option.none()] as const;
          const next = rows.at(-1)?.task.entityId;
          if (!next || seen.has(next))
            return yield* Effect.fail(new Error("Invalid task export cursor."));
          seen.add(next);
          return [rows, Option.some(next)] as const;
        }),
      );
      for await (const { task, assignee, updatedAt } of Stream.toAsyncIterable(pages)) {
        yield {
          recordType: "task",
          entityId: task.entityId,
          projectEntityId: task.projectEntityId,
          parentTaskEntityId: task.parentTaskEntityId,
          title: task.title,
          description: task.description,
          status: task.status,
          priority: task.priority,
          assigneeActorEntityId: task.assigneeActorEntityId,
          assigneeName: assignee?.name ?? null,
          dueDate: task.dueDate,
          updatedAt,
        };
      }
    }
    return { records: records(), columns };
  });
}
