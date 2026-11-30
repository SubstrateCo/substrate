import type { McpInput, ServerToolName } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { listRecordActivity } from "../activity/record-activity";
import { agentActions } from "../agent-work/actions";
import { attachReference, detachReference } from "../context/service";
import { createAttachmentRepository } from "../files/repository";
import { taskRepository } from "../tasks/repository";
import { mcpAgentWorkTools } from "./agent-work";
import { mcpCalendarTools } from "./calendar";
import { mcpContactTools } from "./contacts";
import { mcpContextQueries } from "./context";
import { mcpCrmTools } from "./crm";
import { mcpFileQueries, type FileContentReader } from "./files";
import { mcpInterfaceTools } from "./interfaces";
import { listLinkedMessages } from "./links";
import { mcpMessagingQueries } from "./messaging";
import { mcpNotificationTools } from "./notifications";
import { publishingTools } from "./publishing";
import { mcpSearchQueries } from "./search";
import { mcpTableTools } from "./tables";
import { mcpTaskQueries } from "./tasks";
import type { ServerTurn } from "./turn";
import { agentWrites } from "./writes";

type Agent = Parameters<typeof agentActions>[2];

type ToolPayload = object;
export type ToolHandlers = {
  [K in ServerToolName]: (input: McpInput<K>) => Promise<ToolPayload>;
};

/** Who runs the tool: an agent's live turn, an approved proposal, or a person's interface. */
export type ToolRun =
  | { kind: "turn"; turn: ServerTurn }
  | { kind: "proposal"; id: string; turnId: string }
  | { kind: "interface" };

export const needsLiveTurn = "This tool needs a live turn. It cannot run in a background turn.";

export function serverToolHandlers(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Agent & { userName: string },
  run: ToolRun,
  reader?: FileContentReader,
): ToolHandlers {
  const actor = { id: agent.entityId, name: agent.name, type: agent.type };
  const tasks = taskRepository(ctx);
  const files = mcpFileQueries(ctx, identity, reader);
  const writes = agentWrites(ctx, identity, agent);
  const context = mcpContextQueries(ctx, identity);
  const queries = mcpTaskQueries(ctx, identity);
  const messaging = mcpMessagingQueries(ctx, identity);
  const search = mcpSearchQueries(ctx, identity);
  const crm = () => mcpCrmTools(ctx, identity);
  const contacts = () => mcpContactTools(ctx, identity);
  const tables = mcpTableTools(ctx, identity);
  const interfaces = mcpInterfaceTools(ctx);
  const calendar = mcpCalendarTools(ctx);
  const own = () => {
    if (run.kind !== "turn") throw new ValidationError(needsLiveTurn);
    return mcpAgentWorkTools(ctx, identity, run.turn);
  };
  async function reply(input: McpInput<"reply">) {
    if (run.kind === "turn") {
      return publishingTools(
        ctx,
        identity,
        { ...agent, userAgentId: run.turn.userAgentId },
        run.turn,
      ).reply(input);
    }
    if (run.kind === "interface" || !input.to || input.ask)
      throw new ValidationError(needsLiveTurn);
    const message = await writes.postMessage({
      conversationId: input.to.conversationId,
      threadId: input.to.threadId,
      body: input.body,
      requestId: run.id,
      originTurnId: run.turnId,
    });
    return {
      messageId: message.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
      questionId: null,
      createdAt: message.createdAt.toISOString(),
    };
  }
  return {
    list_tables: (value) => tables.list(value),
    get_table: (value) => tables.get(value),
    query_table_rows: (value) => tables.query(value),
    get_table_row: (value) => tables.row(value),
    create_table: (value) => tables.create(value),
    update_table: (value) => tables.update(value),
    mutate_table_rows: (value) => tables.mutate(value),
    delete_table_rows: (value) => tables.mutate(value),
    list_table_activity: (value) => tables.activity(value),
    share_table: (value) => tables.share(value),
    list_interfaces: () => interfaces.list(),
    get_interface: (value) => interfaces.get(value),
    create_interface: (value) => interfaces.create(value),
    update_interface: (value) => interfaces.update(value),
    share_interface: (value) => interfaces.share(value),
    list_calendars: () => calendar.list(),
    list_calendar_events: (value) => calendar.events(value),
    get_calendar_event: (value) => calendar.event(value),
    create_crm_from_message: async (value) => crm().createFromMessage(value),
    list_activity: async ({ entityId, limit, before }) =>
      listRecordActivity(ctx, entityId, { limit, before }),
    get_crm_settings: async () => crm().settings(),
    update_crm_settings: async (value) => crm().updateSettings(value),
    create_crm_follow_up: async (value) => crm().createFollowUp(value),
    list_crm_records: async (value) => crm().list(value),
    get_crm_record: async (value) => crm().get(value),
    get_crm_pipeline: async () => crm().pipeline(),
    create_crm_account: async (value) => crm().createAccount(value),
    update_crm_account: async (value) => crm().updateAccount(value),
    create_crm_deal: async (value) => crm().createDeal(value),
    update_crm_deal: async (value) => crm().updateDeal(value),
    transition_crm_deal: async (value) => crm().transition(value),
    list_contacts: async (value) => contacts().list(value),
    get_contact: async (value) => contacts().get(value),
    find_contacts: async (value) => contacts().find(value),
    create_contact: async (value) => contacts().create(value),
    create_contact_from_message: async (value) => contacts().createFromMessage(value),
    update_contact: async (value) => contacts().update(value),
    change_contact_detail: async (value) => contacts().changeDetail(value),
    archive_contact: async (value) => contacts().archive(value),
    list_interactions: async (value) => contacts().listInteractions(value),
    search_interactions: async (value) => contacts().searchInteractions(value),
    get_interaction: async (value) => contacts().getInteraction(value.entityId),
    create_interaction: async (value) => contacts().createInteraction(value),
    update_interaction: async (value) => contacts().updateInteraction(value),
    publish_interaction: async (value) => contacts().publishInteraction(value),
    delete_interaction: async (value) => contacts().deleteInteraction(value),
    list_notifications: (value) => mcpNotificationTools(ctx, identity).list(value),
    set_crm_affiliation: async (value) => crm().setAffiliation(value),
    remove_crm_affiliation: async (value) => crm().removeAffiliation(value),
    list_crm_follow_ups: async (value) => crm().followUps(value.entityId),
    get_me: () => context.getMe(actor, agent.userName),
    search_names: (value) => search.names(value),
    search_content: (value) => search.content(value),
    list_assignees: (value) => context.listAssignees(value),
    list_projects: (value) => queries.listProjects(value),
    get_project: (value) => queries.getProject(value),
    list_tasks: (value) => queries.listTasks(value),
    get_task: (value) => queries.getTask(value.taskId),
    list_task_activity: (value) => queries.listActivity(value),
    list_conversations: (value) => messaging.listConversations(value),
    read_conversation: (value) => messaging.readConversation(value),
    read_thread: (value) => messaging.readThread(value),
    list_linked_messages: (value) => listLinkedMessages(ctx, identity, value),
    list_files: (value) => files.list(value),
    read_file: (value) => files.read(value),
    download_file: (value) => files.download(value),
    async attach_task_file(value) {
      const task = await tasks.get(value.taskId, "edit");
      await createAttachmentRepository(ctx).addTaskFromMessage({
        taskEntityId: task.entityId,
        projectEntityId: task.projectEntityId,
        messageId: value.file.messageId,
        attachmentId: value.file.attachmentId,
      });
      return queries.getTask(task.entityId);
    },
    create_task: (value) => writes.createTask(value),
    update_task: (value) => writes.updateTask(value),
    move_task: (value) => writes.moveTask(value),
    create_project: (value) => writes.createProject(value),
    update_project: (value) => writes.updateProject(value),
    delete_task: (value) => writes.deleteTask(value),
    archive_project: (value) => writes.archiveProject(value),
    restore_project: (value) => writes.restoreProject(value),
    delete_project: (value) => writes.deleteProject(value),
    share_project: (value) => writes.shareProject(value),
    revoke_project_access: (value) => writes.revokeProjectAccess(value),
    archive_crm_record: async (value) => crm().archiveRecord(value),
    assign_crm_owner: async (value) => crm().assignOwner(value),
    share_crm_record: async (value) => crm().share(value),
    revoke_crm_access: async (value) => crm().revoke(value),
    async get_task_discussion(value) {
      return { conversationId: await tasks.ensureDiscussion(value.taskId) };
    },
    async add_task_link(value) {
      await tasks.addLink(value.taskId, value.relation, value.otherTaskId);
      return queries.getTask(value.taskId);
    },
    async remove_task_link(value) {
      await tasks.removeLink(value.taskId, value.linkId);
      return queries.getTask(value.taskId);
    },
    reply,
    list_routines: () => own().listRoutines(),
    create_routine: (value) => own().createRoutine(value),
    update_routine: (value) => own().updateRoutine(value),
    delete_routine: (value) => own().deleteRoutine(value),
    start_helper: (value) => own().startHelper(value),
    list_helpers: () => own().listHelpers(),
    message_helper: (value) => own().messageHelper(value),
    stop_helper: (value) => own().stopHelper(value),
    finish_helper: (value) => own().finishHelper(value),
    async attach_message(value) {
      return { changed: await attachReference(ctx, identity, value, value.target) };
    },
    async detach_message(value) {
      return { changed: await detachReference(ctx, identity, value, value.target) };
    },
  };
}
