import { publishProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import {
  projectArchivedRequest,
  projectExport,
  projectList,
  projectRequest,
  projectRevocationRequest,
  projectTasksRequest,
  taskLocationRequest,
  tasksWrite,
} from "@substrate/contracts/tasks/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { exportResponse } from "../../shared/export/export";
import { respond, v } from "../../shared/http";
import { serviceResult } from "../../shared/service-result";
import { exportProject } from "./export";
import { mutateTasks } from "./service";
import { Hono } from "hono";

export function createTasksRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/assigned",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.tasks.assigned()),
    )
    .get("/export", v("query", projectExport), ep.scopes.workspace("query"), async (c) => {
      const input = c.req.valid("query");
      const result = await exportProject(c.var.scope, input);
      if (!result.success) return respond(c, result);
      return exportResponse(
        c,
        result.data,
        input.format ?? "csv",
        `project-${input.projectEntityId}`,
      );
    })
    .get(
      "/task-location",
      ...ep.workspace("query", taskLocationRequest, (s, input) =>
        s.repositories.tasks.getLocation(input.taskEntityId),
      ),
    )
    .get(
      "/task",
      ...ep.workspace("query", taskLocationRequest, async (s, input) => ({
        description: (await s.repositories.tasks.get(input.taskEntityId)).description,
      })),
    )
    .get(
      "/task-inspector",
      ...ep.workspace(
        "query",
        projectRequest.extend({ taskEntityId: taskLocationRequest.shape.taskEntityId }),
        (s, input) =>
          s.repositories.projects.getTaskInspector(input.projectEntityId, input.taskEntityId),
      ),
    )
    .get(
      "/task-destinations",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.projects.taskDestinations()),
    )
    .get(
      "/projects",
      ...ep.workspace("query", projectList, (s, input) =>
        s.repositories.projects.list(input.archived),
      ),
    )
    .get(
      "/projects/:projectEntityId/task-configuration",
      v("param", projectRequest.pick({ projectEntityId: true })),
      v("query", workspaceInput),
      ep.scopes.workspace("query"),
      async (c) => {
        const result = await serviceResult(() =>
          c.var.scope.repositories.projects.taskConfiguration(c.req.valid("param").projectEntityId),
        );
        // oxlint-disable-next-line architecture/layer-syntax -- This endpoint's contract returns configuration directly, not a result envelope.
        return result.success ? c.json(result.data) : respond(c, result);
      },
    )
    .put(
      "/projects/:projectEntityId/task-configuration",
      v("param", projectRequest.pick({ projectEntityId: true })),
      v("query", workspaceInput),
      v("json", publishProjectTaskConfiguration),
      ep.scopes.workspace("query"),
      async (c) => {
        const result = await serviceResult(async () =>
          ep.publish(
            await c.var.scope.repositories.projects.publishTaskConfiguration(
              c.req.valid("param").projectEntityId,
              c.req.valid("json"),
            ),
          ),
        );
        // oxlint-disable-next-line architecture/layer-syntax -- This endpoint's contract returns configuration directly, not a result envelope.
        return result.success ? c.json(result.data) : respond(c, result);
      },
    )
    .get(
      "/project-revocation",
      ...ep.workspace("query", projectRevocationRequest, (s, input) =>
        s.repositories.projects.previewRevocation(input.projectEntityId, input.actorEntityId),
      ),
    )
    .get(
      "/project",
      ...ep.workspace("query", projectRequest, (s, input) =>
        s.repositories.projects.getDetail(input.projectEntityId),
      ),
    )
    .get(
      "/project-tasks",
      ...ep.workspace("query", projectTasksRequest, (s, input) =>
        s.repositories.projects.getTasks(input.projectEntityId, input.taskEntityIds),
      ),
    )
    .get(
      "/project-archived",
      ...ep.workspace("query", projectArchivedRequest, (s, input) =>
        s.repositories.projects.archivedTasks(input.projectEntityId, input.cursor),
      ),
    )
    .post("/mutations", ...ep.workspaceWrite("json", tasksWrite, mutateTasks));
}
