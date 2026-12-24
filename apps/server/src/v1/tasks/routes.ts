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

import { exportResponse } from "../../shared/export/export";
import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { TasksService } from "./service";
import { Hono } from "hono";

export function createTasksRoutes(services: TasksService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/assigned", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await services.getAssigned(c.var.scope)),
    )
    .get("/export", v("query", projectExport), scopes.workspace("query"), async (c) => {
      const input = c.req.valid("query");
      const result = await services.export(c.var.scope, input);
      if (!result.success) return respond(c, result);
      return exportResponse(
        c,
        result.data,
        input.format ?? "csv",
        `project-${input.projectEntityId}`,
      );
    })
    .get("/task-location", v("query", taskLocationRequest), scopes.workspace("query"), async (c) =>
      respond(c, await services.getTaskLocation(c.var.scope, c.req.valid("query"))),
    )
    .get("/task", v("query", taskLocationRequest), scopes.workspace("query"), async (c) =>
      respond(c, await services.getTask(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/task-inspector",
      v("query", projectRequest.extend({ taskEntityId: taskLocationRequest.shape.taskEntityId })),
      scopes.workspace("query"),
      async (c) => respond(c, await services.getTaskInspector(c.var.scope, c.req.valid("query"))),
    )
    .get("/task-destinations", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await services.taskDestinations(c.var.scope)),
    )
    .get("/projects", v("query", projectList), scopes.workspace("query"), async (c) =>
      respond(c, await services.listProjects(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/projects/:projectEntityId/task-configuration",
      v("param", projectRequest.pick({ projectEntityId: true })),
      v("query", workspaceInput),
      scopes.workspace("query"),
      async (c) => {
        const result = await services.getTaskConfiguration(
          c.var.scope,
          c.req.valid("param").projectEntityId,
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
      scopes.workspace("query"),
      async (c) => {
        const result = await services.publishTaskConfiguration(
          c.var.scope,
          c.req.valid("param").projectEntityId,
          c.req.valid("json"),
        );
        // oxlint-disable-next-line architecture/layer-syntax -- This endpoint's contract returns configuration directly, not a result envelope.
        return result.success ? c.json(result.data) : respond(c, result);
      },
    )
    .get(
      "/project-revocation",
      v("query", projectRevocationRequest),
      scopes.workspace("query"),
      async (c) => respond(c, await services.previewRevocation(c.var.scope, c.req.valid("query"))),
    )
    .get("/project", v("query", projectRequest), scopes.workspace("query"), async (c) =>
      respond(c, await services.getProject(c.var.scope, c.req.valid("query"))),
    )
    .get("/project-tasks", v("query", projectTasksRequest), scopes.workspace("query"), async (c) =>
      respond(c, await services.getProjectTasks(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/project-archived",
      v("query", projectArchivedRequest),
      scopes.workspace("query"),
      async (c) => respond(c, await services.getProjectArchived(c.var.scope, c.req.valid("query"))),
    )
    .post("/mutations", v("json", tasksWrite), scopes.workspace("json"), async (c) =>
      respond(c, await services.mutateTasks(c.var.scope, c.req.valid("json"))),
    );
}
