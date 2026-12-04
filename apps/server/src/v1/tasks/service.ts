import type {
  projectList,
  projectRequest,
  taskLocationRequest,
  taskAttentionInput,
  tasksWrite,
} from "@substrate/contracts/tasks/input";

import type { createCommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import { exportProject } from "./export";
import type { z } from "zod";

export function createTasksService(deps: {
  publish: ReturnType<typeof createCommittedPublisher>;
  ensureOwnedAgentActors(identity: { organizationId: string; userId: string }): Promise<void>;
}) {
  const publishCommitted = deps.publish;
  function getAttention(scope: WorkspaceScope, input: z.output<typeof taskAttentionInput>) {
    return serviceResult(() => scope.repositories.tasks.attention(input.today));
  }
  function getAssigned(scope: WorkspaceScope) {
    return serviceResult(() => scope.repositories.tasks.assigned());
  }
  function listProjects(scope: WorkspaceScope, input: z.output<typeof projectList>) {
    return serviceResult(async () => {
      const { repositories } = scope;
      return repositories.projects.list(input.archived);
    });
  }

  function getProject(scope: WorkspaceScope, input: z.output<typeof projectRequest>) {
    return serviceResult(async () => {
      await deps.ensureOwnedAgentActors({
        organizationId: scope.organizationId,
        userId: scope.userId,
      });
      const { repositories } = scope;
      return repositories.projects.getDetail(input.projectEntityId);
    });
  }

  function getTaskLocation(scope: WorkspaceScope, input: z.output<typeof taskLocationRequest>) {
    return serviceResult(async () => {
      const { repositories } = scope;
      const task = await repositories.tasks.get(input.taskEntityId);
      return { projectEntityId: task.projectEntityId };
    });
  }

  function mutateTasks(scope: WorkspaceScope, input: z.output<typeof tasksWrite>) {
    return serviceResult(async () => {
      const { repositories } = scope;
      const result = await repositories.transaction(async (repos) => {
        switch (input.action) {
          case "createProject":
            return { id: (await repos.projects.create(input)).entityId };
          case "updateProject":
            await repos.projects.update(input.projectEntityId, input);
            break;
          case "setProjectPicture":
            await repos.projects.setPicture(input.projectEntityId, input.image);
            break;
          case "createTask":
            return { id: (await repos.tasks.create(input)).entityId };
          case "updateTask":
            await repos.tasks.update(input.taskEntityId, input, input.projectEntityId);
            return { id: input.taskEntityId };
          case "archiveProject":
            await repos.projects.archive(input.projectEntityId);
            break;
          case "restoreProject":
            await repos.projects.restore(input.projectEntityId);
            break;
          case "deleteProject":
            await repos.projects.delete(input.projectEntityId);
            break;
          case "archiveTask":
          case "restoreTask":
            await repos.tasks.setArchived(
              input.taskEntityId,
              input.action === "archiveTask",
              input.projectEntityId,
            );
            return { id: input.taskEntityId };
          case "deleteTask":
            await repos.tasks.delete(input.taskEntityId, input.projectEntityId);
            return { id: input.taskEntityId };
          case "moveTask":
            await repos.tasks.move(
              input.taskEntityId,
              input.projectEntityId,
              input.destinationProjectEntityId,
              input.parentTaskEntityId,
            );
            return { id: input.taskEntityId };
          case "addTaskLink":
            await repos.tasks.addLink(
              input.taskEntityId,
              input.relation,
              input.otherTaskEntityId,
              input.projectEntityId,
            );
            return { id: input.taskEntityId };
          case "removeTaskLink":
            await repos.tasks.removeLink(input.taskEntityId, input.linkId, input.projectEntityId);
            return { id: input.taskEntityId };
          case "share":
            await repos.projects.share(input.projectEntityId, input.actorEntityId, input.level);
            break;
          case "revoke":
            await repos.projects.revoke(input.projectEntityId, input.actorEntityId);
            break;
        }
        return { id: input.projectEntityId };
      });
      return publishCommitted(result);
    });
  }
  return {
    export: exportProject,
    getAttention,
    getAssigned,
    listProjects,
    getProject,
    getTaskLocation,
    mutateTasks,
  };
}
export type TasksService = ReturnType<typeof createTasksService>;
