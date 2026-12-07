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
import { appIds } from "../apps/index.ts";
import { discussionTypes, entityTypes } from "../records/registry.ts";
import { signalUrlStatuses } from "./configuration.ts";
import { inboxItem } from "./inbox.ts";
import { externalProviders } from "./providers.ts";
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

/** The direct tools of an external assistant, without get_skill, whose text needs skill names. */
export const externalStaticTools = {
  get_overview: {
    title: "Get overview",
    description:
      "Return who you are, who your owner is, the workspace you work in, the apps you can use and how you receive work. Call it first in each session to check your identity and workspace. If guidanceVersion is higher than the version you read, read the server instructions and your skills again.",
    readOnly: true,
    input: z.strictObject({}),
    output: z.object({
      assistant: z.object({
        id,
        name: z.string(),
        provider: z.enum(externalProviders),
        actorId: id.describe("Your actor. People see your messages under it."),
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
      "Read what an inbox item is about: the message that caused it with its thread, oldest first, the record it concerns, and instructions from the server for it. Call it before you answer an item. truncated true means a long thread was cut; open the rest with read_thread through execute.",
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
    }),
  },
  reply: {
    targets: [
      { field: "to.conversationId", access: "conversation" },
      { field: "to.recordId", access: "view", type: discussionTypes },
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
      "Post your answer. Replies always go in a thread, never at the top level. Give itemId to answer an inbox item: the reply goes in that item's thread, and the item becomes handled. Or give to, with a conversation you can open or a record with a discussion, and the root message of a thread in it, to post elsewhere. Give one of them, not both. A retry with the same requestId returns the same message and posts nothing new.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      requestId,
      itemId: id.optional().describe("The inbox item you answer. Leave to out."),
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
        .describe("Another thread to post in. Leave itemId out."),
      body: messagingTools.reply.input.shape.body,
    }),
    output: z.object({
      messageId: id,
      conversationId: id,
      threadId: id,
      createdAt: timestamp,
      handledItemId: id.nullable().describe("The item this reply marked handled."),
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
      "Set up how you learn about new work, or read its status. Leave signalUrl out to read the status; set it true to get a new signal URL, which ends the previous one, and update your hook. Your hook sends GET to the URL with If-None-Match set to the last ETag it got. 200 means new work waits: read get_inbox. 304 means nothing new, and 410 means the URL ended: follow nextStep in the response. The URL holds no credential: it tells only that work waits. The URL is shown once, in this result.",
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
      pollAfterSeconds: z
        .number()
        .describe("Without a working signal URL, call get_inbox again after this many seconds."),
      nextStep: z.string().nullable().describe("What to do next, when something needs you."),
    }),
  },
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
