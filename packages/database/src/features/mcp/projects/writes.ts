import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { agentActions } from "../../agent-work/actions";
import { resolveActor } from "../../agent-work/actor-alias";
import { crmRepository } from "../../crm/repository";
import { readScalarExtensions, writeScalarExtensions } from "../record-extensions";
import { mcpTaskQueries } from "./tasks";

export function agentWrites(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Parameters<typeof agentActions>[2],
) {
  const actions = agentActions(ctx, identity, agent);
  const queries = mcpTaskQueries(ctx, identity);
  async function updateTask(
    tx: RepositoryContext,
    input: Pick<McpInput<"update_task">, "taskId" | "changes">,
  ) {
    const { extensions, ...changes } = input.changes;
    if (changes.variant) {
      await agentActions(tx, identity, agent).updateTask({
        taskId: input.taskId,
        changes: { ...changes, variantExtensions: extensions },
      });
      return extensions ? readScalarExtensions(tx, "task", input.taskId) : undefined;
    }
    if (Object.keys(changes).length)
      await agentActions(tx, identity, agent).updateTask({ taskId: input.taskId, changes });
    return extensions ? writeScalarExtensions(tx, "task", input.taskId, extensions) : undefined;
  }
  return {
    async createTask(input: McpInput<"create_task">) {
      return ctx.transaction(async (tx) => {
        const { extensions, ...native } = input;
        let task;
        if (!native.sourceRecordId) {
          task = await agentActions(tx, identity, agent).createTask({
            ...native,
            variantExtensions: extensions,
          });
        } else {
          if (native.sourceMessageId || native.parentTaskId || native.useSourceThreadAsDiscussion)
            throw new ValidationError(
              "A follow-up task takes sourceRecordId alone: leave out sourceMessageId and parentTaskId.",
            );
          const { sourceRecordId, projectId, assigneeActorId, ...fields } = native;
          // Asking for the follow-up is the owner's approval of its text for the project's readers.
          task = await crmRepository(tx).createFollowUp({
            ...fields,
            variantExtensions: extensions,
            entityId: sourceRecordId,
            projectEntityId: projectId,
            assigneeActorEntityId: await resolveActor(tx, identity, assigneeActorId),
            consentToTaskAudience: true,
          });
        }
        const extensionResult = extensions
          ? await readScalarExtensions(tx, "task", task.entityId)
          : undefined;
        const result: McpOutput<"create_task"> = await mcpTaskQueries(tx, identity).getTask(
          task.entityId,
        );
        if (extensionResult) result.extensions = extensionResult;
        return result;
      });
    },
    async updateTask(input: Parameters<typeof actions.updateTask>[0]) {
      return ctx.transaction(async (tx) => {
        const extensions = await updateTask(tx, input);
        const result: McpOutput<"update_task"> = await mcpTaskQueries(tx, identity).getTask(
          input.taskId,
        );
        if (extensions) result.extensions = extensions;
        return result;
      });
    },
    async updateTasks({ updates }: McpInput<"update_tasks">) {
      return ctx.transaction(async (tx) => {
        const extensions = [];
        for (const update of updates) extensions.push(await updateTask(tx, update));
        const queries = mcpTaskQueries(tx, identity);
        const tasks = [];
        for (const [index, update] of updates.entries()) {
          const task: McpOutput<"update_task"> = await queries.getTask(update.taskId);
          if (extensions[index]) task.extensions = extensions[index];
          tasks.push(task);
        }
        return { tasks };
      });
    },
    async createProject(input: Parameters<typeof actions.createProject>[0]) {
      return queries.getProject({ projectId: (await actions.createProject(input)).entityId });
    },
    async updateProject(input: Parameters<typeof actions.updateProject>[0]) {
      return queries.getProject({ projectId: (await actions.updateProject(input)).entityId });
    },
    postMessage: actions.postMessage,
  };
}
