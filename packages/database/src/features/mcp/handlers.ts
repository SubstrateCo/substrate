import type { ActivityPage } from "@substrate/contracts/activity";
import type { McpInput, ServerToolName } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { activityPage, listActivity } from "../activity/activity";
import { agentActions } from "../agent-work/actions";
import { responsibleRecords } from "../context/records/responsible";
import { attachReference, detachReference } from "../context/service";
import { createAttachmentRepository } from "../files/repository";
import { ensureDiscussion } from "../messaging/discussions";
import { moveMessages } from "../messaging/messages/message-moves";
import { taskRepository } from "../tasks/repository";
import { mcpAgentWorkTools } from "./agent-work";
import { mcpCalendarTools } from "./calendar";
import { mcpCompanyTools } from "./companies";
import { mcpContactTools } from "./contacts";
import { mcpContextQueries } from "./context";
import { mcpCrmTools } from "./crm";
import { mcpFileQueries, type FileContentReader } from "./files";
import { mcpInterfaceTools } from "./interfaces";
import { listLinkedMessages } from "./links";
import { mcpMessagingQueries } from "./messaging";
import { mcpNotificationTools } from "./notifications";
import { publishingTools } from "./publishing";
import { mcpRecordTools } from "./records";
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

/** list_activity keeps its output this phase: no labels, pictures or message sources. */
function agentActivityPage(page: ActivityPage) {
  return {
    items: page.items.map(({ label: _label, source: _source, actor, ...item }) => ({
      ...item,
      actor: { type: actor.type, displayName: actor.displayName },
    })),
    nextCursor: page.nextCursor,
  };
}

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
  const companies = () => mcpCompanyTools(ctx, identity);
  const tables = mcpTableTools(ctx, identity);
  const interfaces = mcpInterfaceTools(ctx);
  const calendar = mcpCalendarTools(ctx);
  const records = mcpRecordTools(ctx, identity);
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
    get_record: (value) => records.get(value),
    list_related: (value) => records.related(value),
    link_records: (value) => records.link(value),
    unlink_records: (value) => records.unlink(value),
    list_responsible_records: (value) => responsibleRecords(ctx, value),
    list_tables: (value) => tables.list(value),
    query_table_rows: (value) => tables.query(value),
    create_table: (value) => tables.create(value),
    update_table: (value) => tables.update(value),
    mutate_table_rows: (value) => tables.mutate(value),
    delete_table_rows: (value) => tables.mutate(value),
    list_table_activity: (value) => tables.activity(value),
    share_table: (value) => tables.share(value),
    list_interfaces: () => interfaces.list(),
    create_interface: (value) => interfaces.create(value),
    update_interface: (value) => interfaces.update(value),
    share_interface: (value) => interfaces.share(value),
    list_calendars: () => calendar.list(),
    list_calendar_events: (value) => calendar.events(value),
    create_crm_from_message: async (value) => crm().createFromMessage(value),
    list_activity: async ({ recordId, limit, before }) =>
      agentActivityPage(
        activityPage(await listActivity(ctx, recordId, { limit, before, userId: identity.userId })),
      ),
    get_crm_settings: async () => crm().settings(),
    update_crm_settings: async (value) => crm().updateSettings(value),
    create_crm_follow_up: async (value) => crm().createFollowUp(value),
    list_crm_records: async (value) => crm().list(value),
    get_crm_pipeline: async () => crm().pipeline(),
    create_crm_deal: async (value) => crm().createDeal(value),
    update_crm_deal: async (value) => crm().updateDeal(value),
    transition_crm_deal: async (value) => crm().transition(value),
    list_contacts: async (value) => contacts().list(value),
    find_contacts: async (value) => contacts().find(value),
    create_contact: async (value) => contacts().create(value),
    create_contact_from_message: async (value) => contacts().createFromMessage(value),
    update_contact: async (value) => contacts().update(value),
    change_contact_detail: async (value) => contacts().changeDetail(value),
    archive_contact: async (value) => contacts().archive(value),
    list_interactions: async (value) => contacts().listInteractions(value),
    search_interactions: async (value) => contacts().searchInteractions(value),
    create_interaction: async (value) => contacts().createInteraction(value),
    update_interaction: async (value) => contacts().updateInteraction(value),
    publish_interaction: async (value) => contacts().publishInteraction(value),
    delete_interaction: async (value) => contacts().deleteInteraction(value),
    list_notifications: (value) => mcpNotificationTools(ctx, identity).list(value),
    list_companies: async (value) => companies().list(value),
    create_company: async (value) => companies().create(value),
    update_company: async (value) => companies().update(value),
    archive_company: async (value) => companies().archive(value),
    set_contact_affiliation: async (value) => companies().setAffiliation(value),
    remove_contact_affiliation: async (value) => companies().removeAffiliation(value),
    list_crm_follow_ups: async (value) => crm().followUps(value.entityId),
    get_me: () => context.getMe(actor, agent.userName),
    search_names: (value) => search.names(value),
    search_content: (value) => search.content(value),
    list_assignees: (value) => context.listAssignees(value),
    list_projects: (value) => queries.listProjects(value),
    list_tasks: (value) => queries.listTasks(value),
    list_task_activity: (value) => queries.listActivity(value),
    list_conversations: (value) => messaging.listConversations(value),
    read_conversation: (value) => messaging.readConversation(value),
    read_thread: (value) => messaging.readThread(value),
    move_messages: (value) => moveMessages(ctx, identity, value),
    list_linked_messages: (value) => listLinkedMessages(ctx, identity, value),
    list_files: (value) => files.list(value),
    read_file: (value) => files.read(value),
    download_file: (value) => files.download(value),
    async attach_file(value) {
      const { id, changed } = await createAttachmentRepository(ctx).addFromMessage({
        entityId: value.recordId,
        messageId: value.file.messageId,
        attachmentId: value.file.attachmentId,
      });
      const { ref } = await files.resolve({
        type: "record_attachment",
        recordId: value.recordId,
        attachmentId: id,
      });
      return { ...ref, changed };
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
    async get_record_discussion(value) {
      return { conversationId: await ensureDiscussion(ctx, value.recordId) };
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
