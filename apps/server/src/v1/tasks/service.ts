import type { tasksWrite } from "@substrate/contracts/tasks/input";

import type { WorkspaceScope } from "../../shared/scope/types";
import type { z } from "zod";

export function mutateTasks(scope: WorkspaceScope, input: z.output<typeof tasksWrite>) {
  return scope.repositories.transaction(async (repos) => {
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
  });
}
