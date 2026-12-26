import type { McpInput, ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { ProposalAction } from "@substrate/contracts/agent-work";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { accessRequestRepository } from "../access-requests/repository";
import { agentActions } from "../agent-work/actions";
import { responsibleRecords } from "../context/records/responsible";
import { libraryRepository } from "../files/library/library";
import { renameChannel } from "../messaging/conversations/channel-names";
import { removeMessageAttachments } from "../messaging/messages/editing/attachment-removal";
import { moveMessages } from "../messaging/messages/editing/message-moves";
import { objectsRepository } from "../objects/discovery";
import {
  publishAgentObjectConfiguration,
  readAgentObjectConfiguration,
} from "../objects/variants/agent-configuration";
import { mcpAgentWorkTools, subscriptionTools } from "./agent-work/agent-work";
import { mcpAgentTools } from "./agents";
import { mcpCalendarTools } from "./calendar";
import { mcpCompanyTools } from "./contacts/companies";
import { mcpContactTools } from "./contacts/contacts";
import { mcpContextQueries } from "./context";
import { chosenThread, type ServerTurn } from "./execution/turn";
import { mcpFileTools, messageFiles, type FileContentReader } from "./files";
import { mcpInterfaceTools, type PreparePreview } from "./interfaces";
import { createChannel } from "./messaging/channels";
import { editOwnMessage } from "./messaging/editing";
import { mcpMessagingQueries } from "./messaging/messaging";
import { fixedReplyTarget, publishingTools, replyConversation } from "./messaging/publishing";
import { settleThread } from "./messaging/settled";
import { mcpSidebarTools } from "./messaging/sidebar";
import { mcpNotificationTools } from "./notifications";
import { mcpTaskQueries } from "./projects/tasks";
import { agentWrites } from "./projects/writes";
import { requireScalarFields } from "./record-extensions";
import { creationMetadata } from "./records/metadata";
import { mcpRecordTools } from "./records/records";
import { mcpSearchQueries } from "./records/search";
import { mcpTableTools } from "./tables/tables";

type Agent = Parameters<typeof agentActions>[2];

export type ToolServices = FileContentReader & { preparePreview?: PreparePreview };
type ToolPayload = object;
export type ToolHandlers = {
  [K in ServerToolName]: (input: McpInput<K>) => Promise<ToolPayload>;
};

/** External assistants run with their owner's access and no turn. */
export type ToolRun =
  | { kind: "external"; userAgentId: string; approvedProposalId?: string }
  | { kind: "turn"; turn: ServerTurn }
  | {
      kind: "proposal";
      id: string;
      turnId: string;
      userAgentId: string;
      agentReview?: ProposalAction["agentReview"];
    };

const needsLiveTurn = "This tool needs an agent execution context. It cannot run from a proposal.";

export function serverToolHandlers(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Agent & { userName: string },
  run: ToolRun,
  reader: ToolServices,
): ToolHandlers {
  const actor = { id: agent.entityId, name: agent.name, type: agent.type };
  const files = mcpFileTools(ctx, identity, reader);
  const writes = agentWrites(ctx, identity, agent);
  const context = mcpContextQueries(ctx, identity);
  const queries = mcpTaskQueries(ctx, identity);
  const messaging = mcpMessagingQueries(ctx, identity);
  const search = mcpSearchQueries(ctx, identity);
  const contacts = () => mcpContactTools(ctx, identity);
  const companies = () => mcpCompanyTools(ctx, identity);
  const tables = mcpTableTools(ctx, identity);
  const calendar = mcpCalendarTools(ctx);
  const records = mcpRecordTools(ctx, identity);
  const interfaces = mcpInterfaceTools(ctx, reader.preparePreview);
  const own = () => {
    if (run.kind !== "turn") throw new ValidationError(needsLiveTurn);
    return mcpAgentWorkTools(ctx, identity, run.turn);
  };
  const watches = () =>
    run.kind === "proposal" ? subscriptionTools(ctx, identity, run.userAgentId) : own();
  async function reply(input: McpInput<"reply">) {
    if (run.kind === "turn") {
      return publishingTools(
        ctx,
        identity,
        { ...agent, userAgentId: run.turn.userAgentId },
        run.turn,
      ).reply(input);
    }
    if (run.kind !== "proposal" || !input.to || input.ask) throw new ValidationError(needsLiveTurn);
    const target = (await fixedReplyTarget(ctx, identity, input)) ?? {
      conversationId: await replyConversation(ctx, input.to),
      threadId: chosenThread(input.to, input.topLevel ?? false) ?? undefined,
    };
    const message = await writes.postMessage({
      ...target,
      body: input.body,
      requestId: run.id,
      originTurnId: run.turnId,
      attachmentSources: input.attachments,
    });
    return {
      messageId: message.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
      questionId: null,
      createdAt: message.createdAt.toISOString(),
      attachments: (await messageFiles(ctx.db, [message.id])).get(message.id) ?? [],
    };
  }
  return {
    discover_objects: async ({ query, cursor, limit }) => {
      const result = await objectsRepository(ctx).discover({ query, afterTableId: cursor, limit });
      return { builtins: result.builtins, items: result.tables, nextCursor: result.afterTableId };
    },
    read_object_configuration: async (input) => ({
      objectKey: input.objectKey,
      scopeId: input.scopeId,
      configuration: await readAgentObjectConfiguration(ctx, input),
    }),
    publish_object_configuration: async (input) => ({
      objectKey: input.objectKey,
      scopeId: input.scopeId,
      configuration: await publishAgentObjectConfiguration(
        ctx,
        input,
        run.kind === "proposal" || (run.kind === "external" && !!run.approvedProposalId),
      ),
    }),
    request_access: (input) => accessRequestRepository(ctx).request(input),
    remove_message_attachments: async (value) => {
      const result = await removeMessageAttachments(ctx, identity, value.attachments);
      const ids = [...new Set(value.attachments.map((item) => item.messageId))];
      const remaining = await messageFiles(ctx.db, ids);
      return {
        ...result,
        messages: ids.map((messageId) => ({
          messageId,
          attachments: remaining.get(messageId) ?? [],
        })),
      };
    },
    list_file_records: (value) => libraryRepository(ctx).list(value),
    create_folder: (value) => libraryRepository(ctx).createFolder(value),
    save_file: (value) => libraryRepository(ctx).save(value),
    update_file_record: (value) => libraryRepository(ctx).update(value),
    upload_file: (value) => {
      if (run.kind !== "turn") throw new ValidationError(needsLiveTurn);
      return files.upload(value);
    },
    get_record: (value) => records.get(value),
    list_related: (value) => records.related(value),
    link_records: (value) => records.link(value),
    unlink_records: (value) => records.unlink(value),
    archive_records: (value) => records.archive(value),
    delete_records: (value) => records.delete(value),
    share_record: (value) => records.share(value),
    describe_interface_components: (value) => interfaces.components(value),
    preview_interface: (value) => interfaces.preview(value),
    list_interfaces: (value) => interfaces.list(value),
    create_interface: (value) => interfaces.create(value),
    update_interface: (value) => interfaces.update(value),
    list_responsible_records: ({ cursor, ...value }) =>
      responsibleRecords(ctx, { ...value, after: cursor }),
    list_calendars: () => calendar.list(),
    list_custom_tables: (value) => tables.list(value),
    query_custom_rows: (value) => tables.query(value),
    create_custom_table: (value) => tables.create(value),
    configure_custom_table: (value) =>
      tables.update(
        value,
        run.kind === "proposal" || (run.kind === "external" && !!run.approvedProposalId),
      ),
    mutate_custom_rows: (value) => tables.mutate(value),
    delete_custom_rows: (value) => tables.mutate(value),
    list_calendar_events: (value) => calendar.events(value),
    list_activity: (value) => records.activity(value),
    list_contacts: async ({ includeMetadata, ...value }) => ({
      ...(await contacts().list(value)),
      ...(includeMetadata && { metadata: await creationMetadata(ctx, "contact") }),
    }),
    create_contacts: async (value) => {
      await requireScalarFields(ctx, "create_contacts", value);
      return contacts().create(value);
    },
    update_contacts: async (value) => {
      await requireScalarFields(ctx, "update_contacts", value);
      return contacts().update(value);
    },
    change_contact_detail: async (value) => contacts().changeDetail(value),
    list_notifications: (value) => mcpNotificationTools(ctx, identity).list(value),
    list_companies: async ({ includeMetadata, ...value }) => ({
      ...(await companies().list(value)),
      ...(includeMetadata && { metadata: await creationMetadata(ctx, "company") }),
    }),
    create_companies: async (value) => {
      await requireScalarFields(ctx, "create_companies", value);
      return companies().create(value);
    },
    update_companies: async (value) => {
      await requireScalarFields(ctx, "update_companies", value);
      return companies().update(value);
    },
    set_contact_affiliation: async (value) => companies().setAffiliation(value),
    remove_contact_affiliation: async (value) => companies().removeAffiliation(value),
    get_me: () => context.getMe(actor, agent.userName),
    search: (value) => search.search(value),
    list_assignees: (value) => context.listAssignees(value),
    list_projects: (value) => queries.listProjects(value),
    list_tasks: (value) => queries.listTasks(value),
    list_conversations: (value) => messaging.listConversations(value),
    create_channel: (value) => {
      if (run.kind !== "turn" && run.kind !== "external") throw new ValidationError(needsLiveTurn);
      return createChannel(ctx, identity, value);
    },
    update_channel: (value) => renameChannel(ctx, identity, value),
    list_sidebar_sections: () => mcpSidebarTools(ctx, identity).list(),
    move_to_sidebar_section: (value) => mcpSidebarTools(ctx, identity).move(value),
    update_sidebar_section: (value) => mcpSidebarTools(ctx, identity).update(value),
    read_conversation: (value) => messaging.readConversation(value),
    read_thread: (value) => messaging.readThread(value),
    move_messages: (value) => moveMessages(ctx, identity, value),
    settle_thread: (value) => settleThread(ctx, identity, agent, value),
    list_files: (value) => files.list(value),
    read_file: (value) => files.read(value),
    download_file: (value) => files.download(value),
    attach_file: (value) => files.attach(value),
    create_tasks: (value) => writes.createTasks(value),
    update_tasks: (value) => writes.updateTasks(value),
    create_projects: (value) => writes.createProjects(value),
    update_projects: (value) => writes.updateProjects(value),
    reply,
    edit_message: (value) => editOwnMessage(ctx, identity, agent, value),
    list_routines: () => own().listRoutines(),
    ...mcpAgentTools(ctx, identity, run),
    list_my_work: (value) => own().listMyWork(value),
    create_routine: (value) => own().createRoutine(value),
    update_routine: (value) => own().updateRoutine(value),
    delete_routine: (value) => own().deleteRoutine(value),
    wake_me: (value) => own().wakeMe(value),
    list_wakes: () => own().listWakes(),
    cancel_wake: (value) => own().cancelWake(value),
    subscribe: (value) => watches().subscribe(value),
    update_subscription: (value) => watches().update_subscription(value),
    unsubscribe: (value) => watches().unsubscribe(value),
    list_subscriptions: (value) => own().list_subscriptions(value),
  };
}
