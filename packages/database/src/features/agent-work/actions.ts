import type {
  ProjectCreateInput,
  ProjectUpdateInput,
  ScalarExtensionWrite,
  TaskCreateInput,
  TaskUpdateInput,
} from "@substrate/contracts/agent-tools/tools";
import type { FileSource } from "@substrate/contracts/files/attachments";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../errors";
import { requireMessage } from "../messaging/access";
import { sendMessageAs } from "../messaging/messages/messages";
import { projectRepository } from "../projects/repository";
import { updateTask } from "../tasks/commands";
import { createTaskFromReadMessage } from "../tasks/create-from-message";
import { createTaskInProject } from "../tasks/repository";
import { resolveActor } from "./actor-alias";

type Agent = { entityId: string; name: string; type: ActorType };

export function agentActions(ctx: RepositoryContext, identity: SessionIdentity, agent: Agent) {
  const projects = projectRepository(ctx);
  return {
    async createTask({
      sourceMessageId,
      useSourceThreadAsDiscussion,
      ...value
    }: TaskCreateInput & { variantExtensions?: ScalarExtensionWrite }) {
      if (useSourceThreadAsDiscussion && !sourceMessageId)
        throw new ValidationError(
          "Set sourceMessageId to a channel message when useSourceThreadAsDiscussion is true.",
        );
      return ctx.transaction(async (tx) => {
        const source = sourceMessageId
          ? await requireMessage(tx.db, identity, sourceMessageId)
          : undefined;
        if (source && source.conversation.organizationId !== identity.organizationId)
          throw new AccessDeniedError();
        const input = {
          ...value,
          projectEntityId: value.projectId,
          parentTaskEntityId: value.parentTaskId,
          assigneeActorEntityId: await resolveActor(tx, identity, value.assigneeActorId),
        };
        const project = await tx.requireAccess(input.projectEntityId, "edit");
        if (source)
          return createTaskFromReadMessage(
            tx,
            identity,
            project,
            input,
            source,
            useSourceThreadAsDiscussion,
          );
        return {
          ...(await createTaskInProject(tx, project, input)),
          sourceThreadDiscussion: false,
        };
      });
    },
    /** Changes the supplied fields first, then moves the task when projectId or parentTaskId is set. */
    async updateTask({
      taskId,
      changes,
    }: {
      taskId: string;
      changes: TaskUpdateInput["changes"] & { variantExtensions?: ScalarExtensionWrite };
    }) {
      return ctx.transaction(async (tx) => {
        const { assigneeActorId, ...fields } = changes;
        return updateTask(tx, taskId, {
          ...fields,
          assigneeActorEntityId: await resolveActor(tx, identity, assigneeActorId),
        });
      });
    },
    createProject({ name, description, taskLabels }: ProjectCreateInput) {
      return projects.create({ name, description, taskLabels });
    },
    async updateProject({
      projectId,
      changes,
    }: {
      projectId: string;
      changes: ProjectUpdateInput["changes"];
    }) {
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
