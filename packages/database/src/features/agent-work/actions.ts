import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import type { FileSource } from "@substrate/contracts/files/attachments";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../errors";
import { recordSource } from "../context/source";
import { requireMessage } from "../messaging/access";
import { bindSourceThread } from "../messaging/discussion-target";
import { sendMessageAs } from "../messaging/messages/messages";
import { projectRepository } from "../projects/repository";
import { taskRepository } from "../tasks/repository";
import { resolveActor } from "./actor-alias";

type Agent = { entityId: string; name: string; type: ActorType };

export function agentActions(ctx: RepositoryContext, identity: SessionIdentity, agent: Agent) {
  const { db: tx } = ctx;
  const tasks = taskRepository(ctx);
  const projects = projectRepository(ctx);
  return {
    async createTask({
      sourceMessageId,
      useSourceThreadAsDiscussion,
      ...value
    }: Omit<McpInput<"create_task">, "requestId">) {
      if (useSourceThreadAsDiscussion && !sourceMessageId)
        throw new ValidationError(
          "Set sourceMessageId to a channel message when useSourceThreadAsDiscussion is true.",
        );
      let source;
      if (sourceMessageId) {
        source = await requireMessage(tx, identity, sourceMessageId);
        if (source.conversation.organizationId !== identity.organizationId)
          throw new AccessDeniedError();
      }
      const task = await tasks.create({
        ...value,
        projectEntityId: value.projectId,
        parentTaskEntityId: value.parentTaskId,
        assigneeActorEntityId: await resolveActor(ctx, identity, value.assigneeActorId),
      });
      if (source)
        await recordSource(
          ctx,
          { messageId: source.message.id, conversationId: source.conversation.id },
          { entityId: task.entityId, entityType: "task", accessEntityId: task.projectEntityId },
          source,
        );
      if (useSourceThreadAsDiscussion)
        await bindSourceThread(ctx, identity, task.entityId, sourceMessageId!);
      return { ...task, sourceThreadDiscussion: !!useSourceThreadAsDiscussion };
    },
    /** Changes the supplied fields first, then moves the task when projectId or parentTaskId is set. */
    async updateTask({ taskId, changes }: Pick<McpInput<"update_task">, "taskId" | "changes">) {
      return ctx.transaction(async (tx) => {
        const tasks = taskRepository(tx);
        const { projectId, parentTaskId, labelIds, ...fields } = changes;
        const task =
          Object.keys(fields).length > 0
            ? await tasks.update(taskId, {
                ...fields,
                assigneeActorEntityId: await resolveActor(tx, identity, fields.assigneeActorId),
              })
            : await tasks.get(taskId);
        if (projectId === undefined && parentTaskId === undefined)
          return labelIds === undefined ? task : tasks.update(taskId, { labelIds });
        const destination = projectId ?? task.projectEntityId;
        let parent = parentTaskId;
        if (parent === undefined)
          parent = destination === task.projectEntityId ? task.parentTaskEntityId : null;
        await tasks.move(taskId, task.projectEntityId, destination, parent);
        return labelIds === undefined
          ? tasks.get(taskId)
          : tasks.update(taskId, { labelIds }, destination);
      });
    },
    createProject({
      name,
      description,
      taskLabels,
    }: Omit<McpInput<"create_project">, "requestId">) {
      return projects.create({ name, description, taskLabels });
    },
    async updateProject({ projectId, changes }: Omit<McpInput<"update_project">, "requestId">) {
      return ctx.transaction(async (tx) => {
        const repository = projectRepository(tx);
        const current = await repository.get(projectId);
        return repository.update(projectId, {
          name: changes.name ?? current.name,
          description: changes.description ?? current.description,
          taskLabelChanges: changes.taskLabelChanges,
        });
      });
    },
    postMessage(
      this: void,
      message: {
        conversationId: string;
        threadId?: string;
        body: string;
        requestId: string;
        originTurnId: string;
        attachmentSources?: FileSource[];
        /** The caller just claimed this request's ledger row, so no message holds it yet. */
        freshRequest?: true;
      },
    ) {
      return sendMessageAs(ctx, identity, { actor: agent, authorName: agent.name }, message);
    },
  };
}
