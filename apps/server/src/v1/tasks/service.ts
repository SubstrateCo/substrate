import type { PublishProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type {
  projectArchivedRequest,
  projectList,
  projectRequest,
  projectRevocationRequest,
  projectTasksRequest,
  taskLocationRequest,
  tasksWrite,
} from "@substrate/contracts/tasks/input";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import { exportProject } from "./export";
import type { z } from "zod";

export function createTasksService(deps: { publish: CommittedPublisher }) {
  const mutate = committedMutation(deps.publish);
  function mutateTasks(scope: WorkspaceScope, input: z.output<typeof tasksWrite>) {
    return mutate(() =>
      scope.repositories.transaction(async (repos) => {
        switch (input.action) {
          case "createProject":
            return { id: (await repos.projects.create(input)).entityId };
          case "updateProject":
            await repos.projects.update(input.projectEntityId, input);
            break;
          case "setProjectPicture":
            await repos.projects.setPicture(input.projectEntityId, input.image);
            break;
          case "createTask": {
            const { extensions, ...taskInput } = input;
            const createInput = { ...taskInput, variantExtensions: extensions };
            if (input.sourceMessageId)
              return {
                id: (
                  await repos.context.createTaskFromMessage({
                    ...createInput,
                    requestId: input.requestId ?? crypto.randomUUID(),
                    messageId: input.sourceMessageId,
                  })
                ).entityId,
              };
            return { id: (await repos.tasks.create(createInput)).entityId };
          }
          case "updateTask": {
            const { extensions: updateExtensions, ...updateInput } = input;
            await repos.tasks.update(
              input.taskEntityId,
              { ...updateInput, variantExtensions: updateExtensions },
              input.projectEntityId,
            );
            return { id: input.taskEntityId };
          }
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
            await repos.projects.revoke(input.projectEntityId, input.actorEntityId, {
              expectedAccessVersion: input.expectedAccessVersion,
              expectedArchivedTasks: input.expectedArchivedTasks,
              unassignTasks: input.unassignTasks,
            });
            break;
        }
        return { id: input.projectEntityId };
      }),
    );
  }
  return {
    export: exportProject,
    previewRevocation(scope: WorkspaceScope, input: z.output<typeof projectRevocationRequest>) {
      return serviceResult(() =>
        scope.repositories.projects.previewRevocation(input.projectEntityId, input.actorEntityId),
      );
    },
    getAssigned: (scope: WorkspaceScope) =>
      serviceResult(() => scope.repositories.tasks.assigned()),
    listProjects: (scope: WorkspaceScope, input: z.output<typeof projectList>) =>
      serviceResult(() => scope.repositories.projects.list(input.archived)),
    taskDestinations: (scope: WorkspaceScope) =>
      serviceResult(() => scope.repositories.projects.taskDestinations()),
    getProject: (scope: WorkspaceScope, input: z.output<typeof projectRequest>) =>
      serviceResult(() => scope.repositories.projects.getDetail(input.projectEntityId)),
    getTaskConfiguration: (scope: WorkspaceScope, projectEntityId: string) =>
      serviceResult(() => scope.repositories.projects.taskConfiguration(projectEntityId)),
    publishTaskConfiguration: (
      scope: WorkspaceScope,
      projectEntityId: string,
      input: PublishProjectTaskConfiguration,
    ) =>
      mutate(() =>
        scope.repositories.transaction((repos) =>
          repos.projects.publishTaskConfiguration(projectEntityId, input),
        ),
      ),
    /** The named tasks and their links, to patch a cached project detail after a task hint. */
    getProjectTasks: (scope: WorkspaceScope, input: z.output<typeof projectTasksRequest>) =>
      serviceResult(() =>
        scope.repositories.projects.getTasks(input.projectEntityId, input.taskEntityIds),
      ),
    /** A page of the project's archived tasks, which the project detail leaves out. */
    getProjectArchived: (scope: WorkspaceScope, input: z.output<typeof projectArchivedRequest>) =>
      serviceResult(() =>
        scope.repositories.projects.archivedTasks(input.projectEntityId, input.cursor),
      ),
    /** The task's description, which the project detail leaves out. */
    getTask: (scope: WorkspaceScope, input: z.output<typeof taskLocationRequest>) =>
      serviceResult(async () => {
        const task = await scope.repositories.tasks.get(input.taskEntityId);
        return { description: task.description };
      }),
    getTaskLocation: (scope: WorkspaceScope, input: z.output<typeof taskLocationRequest>) =>
      serviceResult(() => scope.repositories.tasks.getLocation(input.taskEntityId)),
    getTaskInspector: (
      scope: WorkspaceScope,
      input: z.output<typeof projectRequest> & z.output<typeof taskLocationRequest>,
    ) =>
      serviceResult(() =>
        scope.repositories.projects.getTaskInspector(input.projectEntityId, input.taskEntityId),
      ),
    mutateTasks,
  };
}
export type TasksService = ReturnType<typeof createTasksService>;
