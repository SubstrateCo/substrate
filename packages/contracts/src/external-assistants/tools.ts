import { activityFields } from "../activity/activity.ts";
import { agentWorkTools } from "../agent-tools/tools/agent-work.ts";
import { fileRefsOmittedByOlderServers } from "../agent-tools/tools/files.ts";
import { messagingTools } from "../agent-tools/tools/messaging.ts";
import {
  author,
  id,
  page,
  pageInput,
  requestId,
  timestamp,
  type ToolDefinition,
} from "../agent-tools/tools/shared.ts";
import { proposalOutcome } from "../agent-work/requests/proposals.ts";
import { appIds } from "../apps/index.ts";
import { discussionTypes, entityTypes } from "../records/registry.ts";
import { signalUrlStatuses } from "./configuration.ts";
import { externalFileTools } from "./file-tools.ts";
import { inboxItem } from "./inbox.ts";
import { externalProviders } from "./providers.ts";
import { externalRequestKinds, externalRequestStatuses } from "./requests.ts";
import { z } from "zod";

const signalUrlStatus = z.enum(signalUrlStatuses);

/** A message as read_thread shapes it, without the records it references. */
const message = z.object({
  id,
  author,
  body: z.string(),
  createdAt: timestamp,
  attachments: fileRefsOmittedByOlderServers,
});

/** A record event of a subscription item, as get_item_context lists it. */
const subscriptionEvent = z.object({
  activityId: id,
  recordId: id,
  recordType: z.enum(entityTypes),
  change: z.string().describe("What changed, in words."),
  changedFields: z.array(z.enum(activityFields)),
  by: author,
  at: timestamp,
});

/** A request the owner decided, as an approval_result or answer item reports it. */
const decidedRequest = z.object({
  id,
  kind: z.enum(externalRequestKinds),
  status: z.enum(externalRequestStatuses),
  summary: z.string().describe("The call you proposed, or the question you asked."),
  tool: z.string().nullable().describe("The operation you proposed; null for a question."),
  decision: z.enum(["approved", "declined", "answered"]),
  outcome: proposalOutcome
    .nullable()
    .describe(
      "What the approved call did: executed with its result, or failed with the reason. Declined has reason target_deleted when a record it named was deleted before your owner decided. Null for a question.",
    ),
  answer: z.string().nullable().describe("Your owner's answer to your question."),
});

const agentSubscription = agentWorkTools.update_subscription.output;

/** A subscription as the agent tools show it, without the figures and fields of agent turns. */
const subscription = agentSubscription
  .omit({ figures: true, lastFiredAt: true, createdBy: true })
  .extend({
    pauseReason: agentSubscription.shape.pauseReason.describe(
      "agent: you paused it. owner: only your owner can resume it.",
    ),
    eventsMatched: z
      .number()
      .int()
      .nonnegative()
      .describe("Events that reached your inbox since you subscribed."),
  });

/** The direct tools of an external assistant, without get_skill, whose text needs skill names. */
export const externalStaticTools = {
  get_overview: {
    title: "Get overview",
    description:
      "Return which assistant and workspace this server is, who your owner is, the apps you can use and how you receive work. Call it first in each session. With several Substrate servers connected, it tells them apart. If guidanceVersion is higher than the version you read, read the server instructions and your skills again.",
    readOnly: true,
    input: z.strictObject({}),
    output: z.object({
      assistant: z.object({
        id,
        name: z.string(),
        provider: z.enum(externalProviders),
        actorId: id.describe("Your actor. People see your messages under it."),
        mcpUrl: z
          .string()
          .describe("The MCP server URL you are connected to. Tell your owner when they ask."),
      }),
      owner: z.object({ actorId: id, name: z.string() }),
      organization: z.object({ id: z.string(), name: z.string() }),
      enabledApps: z.array(z.enum(appIds)).describe("The apps whose tools you can call."),
      guidanceVersion: z.number().int(),
      receiving: z.object({ signalUrl: signalUrlStatus }),
      time: z.object({
        utc: timestamp,
        ownerTimezone: z
          .string()
          .nullable()
          .describe("Your owner's IANA time zone. Use it for dates your owner names."),
      }),
    }),
  },
  get_inbox: {
    title: "Get inbox",
    description:
      "Read your work queue, oldest first: each item is something your owner asked of you or a change you watch. Items hold references, not text: read each one with get_item_context. Sweep every page until nextCursor is null, then answer each item with reply, or mark it with acknowledge_item.",
    readOnly: true,
    input: z.strictObject({
      state: z
        .enum(["unhandled", "all"])
        .default("unhandled")
        .describe("unhandled (default): items still waiting for you. all: handled items too."),
      ...pageInput,
    }),
    output: page(inboxItem),
  },
  get_item_context: {
    title: "Get item context",
    description:
      "Read what an inbox item is about: the message that caused it with its thread, oldest first, the record it concerns, and instructions from the server for it. For a subscription item: the subscription's instructions, the messages it matched in messages, and the record changes it matched in events. Call it before you answer an item. truncated true means a long thread was cut; open the rest with read_thread through execute.",
    readOnly: true,
    input: z.strictObject({ itemId: id.describe("An item ID from get_inbox.") }),
    output: z.object({
      item: inboxItem,
      place: z
        .object({ conversationId: id, threadId: id })
        .nullable()
        .describe("Where reply with itemId posts. null when the item has no thread to answer in."),
      messages: z.array(message),
      record: z.object({ entityId: id, type: z.enum(entityTypes), title: z.string() }).nullable(),
      instructions: z
        .string()
        .nullable()
        .describe("What the server asks you to do for this item, such as a setup check."),
      truncated: z.boolean(),
      events: z
        .array(subscriptionEvent)
        .optional()
        .describe(
          "The record changes of a subscription item that you can still open, oldest first. Read the records with tools before you act.",
        ),
      request: decidedRequest
        .optional()
        .describe(
          "For an approval_result or answer item: what you asked your owner, and their decision.",
        ),
    }),
  },
  reply: {
    targets: [
      { field: "to.conversationId", access: "conversation" },
      { field: "to.recordId", access: "view", type: discussionTypes },
      ...messagingTools.reply.targets.filter((target) => target.field.startsWith("attachments")),
    ],
    publishes: [
      {
        kind: "message",
        id: "messageId",
        conversationId: "conversationId",
        threadId: "threadId",
        body: "body",
      },
    ],
    title: "Reply",
    description:
      "Post your answer. Replies always go in a thread, never at the top level. Give itemId to answer an inbox item: the reply goes in that item's thread, and the item becomes handled. Or give to, with a conversation you can open or a record with a discussion, and the root message of a thread in it, to post elsewhere. Give one of them, not both, except for an item without a thread of its own, such as a subscription item: give itemId and to, and the reply goes to to. For a subscription item, also pass expectedRevision: a reply fails, and posts nothing, when new events joined the item since you read it. A retry with the same requestId returns the same message and posts nothing new.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      requestId,
      itemId: id
        .optional()
        .describe("The inbox item you answer. Leave to out, unless the item has no thread."),
      expectedRevision: z
        .number()
        .int()
        .optional()
        .describe(
          "The item's revision as you last read it. Required when itemId names a subscription item.",
        ),
      to: z
        .strictObject({
          conversationId: id
            .optional()
            .describe("A conversation you can open. Set this or recordId."),
          recordId: id
            .optional()
            .describe(
              "A record whose shared discussion gets the post. Set this or conversationId.",
            ),
          threadId: id.describe("The root message of the thread to reply under."),
        })
        .optional()
        .describe(
          "Another thread to post in. Leave itemId out, unless the item has no thread of its own.",
        ),
      body: messagingTools.reply.input.shape.body,
      attachments: messagingTools.reply.input.shape.attachments.describe(
        "Files to post with the reply: locators from complete_upload or from readable attachments. Every reader of the destination can open them, even people who cannot open the source. Send only the files your owner asked to share there. body may be empty when you attach files.",
      ),
      ask: messagingTools.reply.input.shape.ask.describe(
        "One question for your owner, shown under the reply, with options when the choices are known. Ask only what the workspace cannot settle. The answer arrives later as an inbox item with reason answer.",
      ),
    }),
    output: z.object({
      messageId: id,
      conversationId: id,
      threadId: id,
      createdAt: timestamp,
      handledItemId: id.nullable().describe("The item this reply marked handled."),
      questionId: id
        .nullable()
        .default(null)
        .describe("The question this reply asked with ask, or null."),
      attachments: fileRefsOmittedByOlderServers,
    }),
  },
  acknowledge_item: {
    title: "Acknowledge item",
    description:
      "Change an inbox item's state without a reply. Set in_progress to claim an item you work on, or handled for an item you will not answer, such as one already answered elsewhere. Pass the revision you last read. A wrong revision fails and the error gives the current revision: read the item again before you retry.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      itemId: id,
      state: z.enum(["in_progress", "handled"]),
      expectedRevision: z.number().int().describe("The item's revision as you last read it."),
    }),
    output: z.object({ item: inboxItem }),
  },
  configure_receiving: {
    title: "Configure receiving",
    description:
      "Set up how you learn about new work, or read its status. Leave signalUrl out to read the status; set it true to get a new signal URL, which ends the previous one, and update your hook. Your hook sends GET to the URL with If-None-Match set to the last ETag it got. 200 means new work waits: read get_inbox. 304 means nothing new, and 410 means the URL ended: follow nextStep in the response. The URL holds no credential: it tells only that work waits. The URL is shown once, in this result. If your platform supports MCP events, subscribe to the assistant.wake event of this server instead: each event says that an inbox item waits, and eventSubscriptions shows your live subscriptions.",
    readOnly: false,
    input: z.strictObject({
      signalUrl: z
        .boolean()
        .optional()
        .describe("true: issue a new signal URL and end the old one. Leave out to read status."),
    }),
    output: z.object({
      signalUrl: z
        .string()
        .nullable()
        .describe(
          "The new URL, only when this call issued it. Save it now: it is not shown again.",
        ),
      signalUrlStatus,
      webhook: z
        .enum(["active", "missing", "ended"])
        .optional()
        .describe(
          "The webhook your owner set in Substrate to wake you at once. You cannot see or change it; ask your owner.",
        ),
      eventSubscriptions: z
        .object({
          active: z.number().int(),
          refreshBefore: timestamp.nullable(),
        })
        .optional()
        .describe(
          "Your live MCP event subscriptions to assistant.wake, and the soonest time one ends unless your platform renews it.",
        ),
      pollAfterSeconds: z
        .number()
        .describe(
          "Without a working signal URL or webhook, call get_inbox again after this many seconds.",
        ),
      nextStep: z.string().nullable().describe("What to do next, when something needs you."),
    }),
  },
  subscribe: {
    title: "Subscribe",
    description:
      "Hear about changes to records, or new messages in a channel or group: matching events reach you later as inbox items with reason subscription, which carry your instructions. Use it when your owner asks you to keep an eye on, watch or follow something. scope record: one record. container: the record and every record inside it. type: every record of recordTypes that your owner can open. conversation: every new message in the channel or group conversationId, top level and thread replies. Changes you make yourself never reach you, and changes by other agents only when your owner includes them. A message that already reaches you as your owner's mention or direct message does not come again. Events that arrive while the subscription's newest item is still unhandled join that item. It is active at once. Subscribing again to the same target returns the existing subscription unchanged; change it with update_subscription.",
    readOnly: false,
    idempotent: true,
    input: agentWorkTools.subscribe.input,
    output: subscription.extend({
      created: z
        .boolean()
        .describe("false: you already had this subscription. It is returned unchanged."),
    }),
  },
  update_subscription: {
    title: "Update subscription",
    description:
      "Change one of your subscriptions. Only the fields you supply change, at once. When your owner says which updates they do not want, leave those kinds out of events, or limit changedFields, and put the rule in instructions. A conversation subscription has no events or changedFields: put what to skip in instructions. paused true stops its events; false resumes it, unless your owner paused it.",
    readOnly: false,
    idempotent: true,
    input: agentWorkTools.update_subscription.input,
    output: subscription,
  },
  unsubscribe: {
    title: "Unsubscribe",
    description:
      "Delete one of your subscriptions when your owner no longer wants its updates, or when what it watches is finished or archived. Items it already created stay in your inbox.",
    readOnly: false,
    destructive: true,
    idempotent: true,
    input: agentWorkTools.unsubscribe.input,
    output: agentWorkTools.unsubscribe.output,
  },
  list_subscriptions: {
    title: "List subscriptions",
    description:
      "List your subscriptions, newest first. Check it before you subscribe, and when your owner asks what you watch.",
    readOnly: true,
    input: agentWorkTools.list_subscriptions.input,
    output: page(subscription),
  },
  ...externalFileTools,
} as const satisfies Record<string, ToolDefinition>;

const getSkillBase = {
  title: "Get skill",
  description:
    "Read one of your skills: the full steps for one kind of work. Read a skill before work it covers, and again when get_overview shows a higher guidanceVersion.",
  readOnly: true,
  input: z.strictObject({
    name: z.string().trim().min(1).max(64).describe("The skill's name, as listed here."),
  }),
  output: z.object({
    name: z.string(),
    description: z.string(),
    content: z.string().describe("The skill in Markdown."),
    version: z.number().int(),
  }),
} satisfies ToolDefinition;

/** get_skill, with the names of the skills it serves in its description. */
export function getSkillTool(names: readonly string[]): typeof getSkillBase {
  if (names.length === 0) return getSkillBase;
  return {
    ...getSkillBase,
    description: `${getSkillBase.description} Skills: ${names.join(", ")}.`,
  };
}

/** Every direct tool of an external assistant. */
export function externalToolsFor(skillNames: readonly string[]) {
  return {
    ...externalStaticTools,
    get_skill: getSkillTool(skillNames),
  } satisfies Record<string, ToolDefinition>;
}

type ExternalTools = ReturnType<typeof externalToolsFor>;
export type ExternalToolName = keyof ExternalTools;
export type ExternalToolInput<K extends ExternalToolName> = z.output<ExternalTools[K]["input"]>;
export type ExternalToolOutput<K extends ExternalToolName> = z.output<ExternalTools[K]["output"]>;
