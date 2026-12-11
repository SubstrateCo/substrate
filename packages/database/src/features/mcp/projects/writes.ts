import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { agentActions } from "../../agent-work/actions";
import { resolveActor } from "../../agent-work/actor-alias";
import { crmRepository } from "../../crm/repository";
import { mcpTaskQueries } from "./tasks";

export function agentWrites(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Parameters<typeof agentActions>[2],
) {
  const actions = agentActions(ctx, identity, agent);
  const queries = mcpTaskQueries(ctx, identity);
  return {
    async createTask(input: McpInput<"create_task">) {
      if (!input.sourceRecordId) return queries.getTask((await actions.createTask(input)).entityId);
      if (input.sourceMessageId || input.parentTaskId || input.useSourceThreadAsDiscussion)
        throw new ValidationError(
          "A follow-up task takes sourceRecordId alone: leave out sourceMessageId and parentTaskId.",
        );
      const { sourceRecordId, projectId, assigneeActorId, ...fields } = input;
      // Asking for the follow-up is the owner's approval of its text for the project's readers.
      const task = await crmRepository(ctx).createFollowUp({
        ...fields,
        entityId: sourceRecordId,
        projectEntityId: projectId,
        assigneeActorEntityId: await resolveActor(ctx, identity, assigneeActorId),
        consentToTaskAudience: true,
      });
      return queries.getTask(task.entityId);
    },
    async updateTask(input: Parameters<typeof actions.updateTask>[0]) {
      return queries.getTask((await actions.updateTask(input)).entityId);
    },
    async updateTasks({ updates }: McpInput<"update_tasks">) {
      return ctx.transaction(async (tx) => {
        const actions = agentActions(tx, identity, agent);
        for (const update of updates) await actions.updateTask(update);
        const queries = mcpTaskQueries(tx, identity);
        const tasks = [];
        for (const update of updates) tasks.push(await queries.getTask(update.taskId));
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
