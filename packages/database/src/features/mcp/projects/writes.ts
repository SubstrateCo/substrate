import type {
  McpInput,
  TaskCreateInput,
  TaskUpdateInput,
  TaskWriteResult,
} from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { agentActions } from "../../agent-work/actions";
import { resolveActor } from "../../agent-work/actor-alias";
import { contactRecordsRepository } from "../../contacts/records";
import { writeThenReadBatch } from "../record-batch";
import { readScalarExtensions, requireScalarFields } from "../record-extensions";
import { mcpTaskQueries } from "./tasks";

export function agentWrites(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Parameters<typeof agentActions>[2],
) {
  const actions = agentActions(ctx, identity, agent);
  async function updateTask(tx: RepositoryContext, input: TaskUpdateInput) {
    const { extensions, ...changes } = input.changes;
    if (Object.keys(changes).length || extensions) {
      await agentActions(tx, identity, agent).updateTask({
        taskId: input.recordId,
        changes: { ...changes, variantExtensions: extensions },
      });
    }
  }
  async function createTask(tx: RepositoryContext, input: TaskCreateInput, requestId: string) {
    const { extensions, ...native } = input;
    if (!native.sourceRecordId)
      return agentActions(tx, identity, agent).createTask({
        ...native,
        variantExtensions: extensions,
      });
    if (native.sourceMessageId || native.parentTaskId || native.useSourceThreadAsDiscussion)
      throw new ValidationError(
        "A follow-up task takes sourceRecordId alone: leave out sourceMessageId and parentTaskId.",
      );
    const { sourceRecordId, projectId, assigneeActorId, ...fields } = native;
    // Asking for the follow-up is the owner's approval of its text for the project's readers.
    return contactRecordsRepository(tx).createFollowUp({
      ...fields,
      requestId,
      variantExtensions: extensions,
      entityId: sourceRecordId,
      projectEntityId: projectId,
      assigneeActorEntityId: await resolveActor(tx, identity, assigneeActorId),
      consentToTaskAudience: true,
    });
  }
  async function taskDetail(
    tx: RepositoryContext,
    recordId: string,
    extensions: TaskCreateInput["extensions"],
  ) {
    const detail: TaskWriteResult = await mcpTaskQueries(tx, identity).getTask(recordId);
    if (extensions) detail.extensions = await readScalarExtensions(tx, "task", recordId);
    return detail;
  }
  return {
    async createTasks(input: McpInput<"create_tasks">) {
      return ctx.transaction(async (tx) => {
        // The shared variant writer also accepts references for the human editor.
        await requireScalarFields(tx, "create_tasks", input);
        return writeThenReadBatch(
          input.records,
          async (record) => (await createTask(tx, record, input.requestId)).entityId,
          (id, record) => taskDetail(tx, id, record.extensions),
          input.returning,
        );
      });
    },
    async updateTasks(input: McpInput<"update_tasks">) {
      return ctx.transaction(async (tx) => {
        await requireScalarFields(tx, "update_tasks", input);
        return writeThenReadBatch(
          input.updates,
          async (update) => {
            await updateTask(tx, update);
            return update.recordId;
          },
          (id, update) => taskDetail(tx, id, update.changes.extensions),
          input.returning,
        );
      });
    },
    async createProjects({ records, returning }: McpInput<"create_projects">) {
      return ctx.transaction((tx) => {
        const actions = agentActions(tx, identity, agent);
        const queries = mcpTaskQueries(tx, identity);
        return writeThenReadBatch(
          records,
          async (record) => (await actions.createProject(record)).entityId,
          (projectId) => queries.getProject({ projectId }),
          returning,
        );
      });
    },
    async updateProjects({ updates, returning }: McpInput<"update_projects">) {
      return ctx.transaction((tx) => {
        const actions = agentActions(tx, identity, agent);
        const queries = mcpTaskQueries(tx, identity);
        return writeThenReadBatch(
          updates,
          async ({ recordId, changes }) => {
            await actions.updateProject({ projectId: recordId, changes });
            return recordId;
          },
          (projectId) => queries.getProject({ projectId }),
          returning,
        );
      });
    },
    postMessage: actions.postMessage,
  };
}
