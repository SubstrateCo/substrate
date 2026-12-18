import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { ProposalAction } from "@substrate/contracts/agent-work";
import {
  contextTargetTypes,
  type RecordLabel,
  type RecordLabelType,
} from "@substrate/contracts/context/input";

import { messageLink, recordLink, workLink, type RecordLink } from "@/lib/navigation/record-links";
import { z } from "zod";

export type ProposalRecord =
  | { access: "loading" }
  | { access: "hidden" }
  /** Deleted after the proposal: the owner could open it then, so the card may say so. */
  | { access: "deleted" }
  | { access: "visible"; label: string; link?: RecordLink };

export interface ProposalProject {
  project: { entityId: string; name: string };
  tasks: readonly { entityId: string; title: string; parentTaskEntityId: string | null }[];
}

export type RecordKind =
  | "conversation"
  | "thread"
  | "project"
  | "task"
  | "message"
  | "person"
  | "record"
  | "interaction";

export interface ProposalLookups {
  organizationId: string;
  label: (id: string) => RecordLabel | null | undefined;
  project: (projectId: string) => ProposalProject | null | undefined;
  /** The records the proposal names that were deleted since, from the request view. */
  deletedIds?: readonly string[];
}

type ProposalField =
  | { label: string; kind: "text"; text: string; markdown: boolean }
  | { label: string; kind: "record"; record: ProposalRecord; recordKind: RecordKind };

/** What a generic record verb acts on, once its record's label is known. */
export type RecordVerbKind = "task" | "project" | "interaction" | "record";

export type ProposalTarget = ReturnType<typeof proposalTarget>;

const loading: ProposalRecord = { access: "loading" };
const hidden: ProposalRecord = { access: "hidden" };
const deleted: ProposalRecord = { access: "deleted" };

function resolve<T>(value: T | null | undefined, visible: (value: T) => ProposalRecord) {
  if (value === undefined) return loading;
  if (value === null) return hidden;
  return visible(value);
}

function labelLink(lookups: ProposalLookups, label: RecordLabel): RecordLink | undefined {
  const { organizationId } = lookups;
  if (label.type === "conversation") return messageLink(organizationId, label.id);
  if (label.type === "message")
    return label.conversationId
      ? messageLink(organizationId, label.conversationId, label.id)
      : undefined;
  // People, pipeline stages, task links and contact details have no page of their own.
  const entityType = contextTargetTypes.find((type) => type === label.type);
  return entityType
    ? recordLink(organizationId, { entityType, entityId: label.id, location: label.location })
    : undefined;
}

const visibleLabel = (lookups: ProposalLookups, label: RecordLabel): ProposalRecord => ({
  access: "visible",
  label: label.title,
  link: labelLink(lookups, label),
});

function labelRecord(
  lookups: ProposalLookups,
  id: string,
  types?: readonly RecordLabelType[],
): ProposalRecord {
  // A deleted record has no label. Only the server's list of deleted records tells it from one
  // the owner cannot open, so a missing label alone never says "deleted".
  if (lookups.deletedIds?.includes(id)) return deleted;
  return resolve(lookups.label(id), (label) =>
    types && !types.includes(label.type) ? hidden : visibleLabel(lookups, label),
  );
}

function createResolver(lookups: ProposalLookups) {
  const record = (id: string, types?: readonly RecordLabelType[]) =>
    labelRecord(lookups, id, types);
  const optional = (id: string | null | undefined, types?: readonly RecordLabelType[]) =>
    id ? record(id, types) : null;
  const child = (
    parent: ProposalRecord,
    id: string | null | undefined,
    matches: (label: RecordLabel) => boolean,
  ): ProposalRecord | null => {
    if (!id) return null;
    if (parent.access === "hidden") return hidden;
    return resolve(lookups.label(id), (label) =>
      matches(label) ? visibleLabel(lookups, label) : hidden,
    );
  };
  return { lookups, record, optional, child };
}

type Resolver = ReturnType<typeof createResolver>;

function parentRecord(organizationId: string, detail: ProposalProject, taskId: string) {
  const task = detail.tasks.find((entry) => entry.entityId === taskId);
  if (!task) return hidden;
  return {
    access: "visible",
    label: task.title,
    link: workLink(organizationId, detail.project.entityId, task.entityId),
  } satisfies ProposalRecord;
}

/** What a record verb acts on: undefined while its label loads, null when it is hidden. */
function verbKind(lookups: ProposalLookups, id: string): RecordVerbKind | null | undefined {
  const label = lookups.label(id);
  if (!label) return label;
  if (label.type === "task" || label.type === "project") return label.type;
  return label.type === "contact_interaction" ? "interaction" : "record";
}

const toolTargetTypes = (
  tool: "archive_record" | "share_record" | "assign_crm_owner",
): readonly RecordLabelType[] =>
  mcpTools[tool].targets
    .flatMap((target) => target.type)
    .map((type): RecordLabelType => (type === "channel" ? "conversation" : type));

const targetTypes = {
  archive_record: toolTargetTypes("archive_record"),
  share_record: toolTargetTypes("share_record"),
  assign_crm_owner: toolTargetTypes("assign_crm_owner"),
};

type ToolInput<K extends keyof typeof mcpTools> = Omit<
  z.output<(typeof mcpTools)[K]["input"]>,
  "requestId"
>;

const typedTools = {
  remove_message_attachments: (
    input: ToolInput<"remove_message_attachments">,
    { record }: Resolver,
  ) => ({
    messages: input.attachments.map((item) => record(item.messageId, ["message"])),
  }),
  reply: (input: ToolInput<"reply">, { record, child }: Resolver) => {
    const { conversationId = "", recordId, threadId } = input.to ?? {};
    if (recordId) return { conversation: record(recordId), discussion: true, thread: null };
    const conversation = record(conversationId, ["conversation"]);
    return {
      conversation,
      discussion: false,
      thread: child(
        conversation,
        threadId,
        (label) => label.type === "message" && label.conversationId === conversationId,
      ),
    };
  },
  move_messages: (input: ToolInput<"move_messages">, { record, optional }: Resolver) => ({
    messages: input.messageIds.map((id) => record(id, ["message"])),
    thread: optional(input.threadId, ["message"]),
    destination: optional(input.conversationId, ["conversation"]),
  }),
  create_task: (input: ToolInput<"create_task">, { record, optional, child }: Resolver) => {
    const project = record(input.projectId, ["project"]);
    return {
      project,
      parentTask: child(
        project,
        input.parentTaskId,
        (label) => label.type === "task" && label.location === input.projectId,
      ),
      sourceMessage: optional(input.sourceMessageId, ["message"]),
      assignee: optional(input.assigneeActorId, ["actor"]),
    };
  },
  update_task: (input: ToolInput<"update_task">, { lookups, record, optional }: Resolver) => {
    const { taskId, changes } = input;
    const taskLabel = lookups.label(taskId);
    let detail: ProposalProject | null | undefined = null;
    if (taskLabel === undefined) detail = undefined;
    else if (taskLabel?.type === "task" && taskLabel.location)
      detail = lookups.project(taskLabel.location);
    const parentId = detail?.tasks.find((entry) => entry.entityId === taskId)?.parentTaskEntityId;
    return {
      task: record(taskId, ["task"]),
      project: resolve(detail, (project) => ({
        access: "visible",
        label: project.project.name,
        link: workLink(lookups.organizationId, project.project.entityId),
      })),
      parentTask:
        detail && parentId ? parentRecord(lookups.organizationId, detail, parentId) : null,
      assignee: optional(changes.assigneeActorId, ["actor"]),
      destination: optional(changes.projectId, ["project"]),
    };
  },
  delete_records: (input: ToolInput<"delete_records">, { record }: Resolver) => ({
    records: input.recordIds.map((id) => record(id, [input.recordType])),
  }),
  archive_record: (input: ToolInput<"archive_record">, { lookups, record }: Resolver) => ({
    kind: verbKind(lookups, input.recordId) ?? null,
    record: record(input.recordId, targetTypes.archive_record),
  }),
  share_record: (input: ToolInput<"share_record">, { record }: Resolver) => ({
    record: record(input.recordId, targetTypes.share_record),
    person: record(input.actorId, ["actor"]),
  }),
  assign_crm_owner: (input: ToolInput<"assign_crm_owner">, { record }: Resolver) => ({
    record: record(input.entityId, targetTypes.assign_crm_owner),
    person: record(input.ownerActorEntityId, ["actor"]),
  }),
};

type TypedTool = keyof typeof typedTools;
type TypedAction = { [K in TypedTool]: { tool: K; input: ToolInput<K> } }[TypedTool];
type TypedTarget = {
  [K in TypedTool]: { type: K; input: ToolInput<K> } & ReturnType<(typeof typedTools)[K]>;
}[TypedTool];
type TypedTargetField = {
  [K in TypedTool]: ReturnType<(typeof typedTools)[K]>[keyof ReturnType<(typeof typedTools)[K]>];
}[TypedTool];

type ParsedInput = { success: true; data: Record<string, Json> } | { success: false };
type OmittableToolInput = {
  omit: (mask: { requestId: true }) => {
    safeParse: (input: ProposalAction["input"]) => ParsedInput;
  };
};

// SAFETY: Object.keys returns the exact keys of typedTools.
const typedSchemas = new Map(
  (Object.keys(typedTools) as TypedTool[]).map((tool) => {
    const schema: OmittableToolInput = mcpTools[tool].input;
    return [tool, schema.omit({ requestId: true })] as const;
  }),
);

function typedAction(action: ProposalAction): TypedAction | null {
  if (!Object.hasOwn(typedTools, action.tool)) return null;
  // SAFETY: hasOwn checked that the name is a key of typedTools.
  const tool = action.tool as TypedTool;
  const parsed = typedSchemas.get(tool)?.safeParse(action.input);
  if (!parsed?.success) return null;
  if (tool === "reply" && !("to" in parsed.data && parsed.data.to)) return null;
  // SAFETY: the input was parsed with the schema of the same tool.
  return { tool, input: parsed.data } as TypedAction;
}

type Json = ProposalAction["input"][string];
type JsonObject = Record<string, Json>;
const recordId = z.uuid();
const jsonObject = z.record(z.string(), z.json());
const primitive = z.union([z.string(), z.number()]);
const typedRef = z.strictObject({ type: z.string(), id: z.uuid() });

function humanize(key: string) {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function fieldLabel(key: string) {
  const name = key.replace(/(Actor)?(Entity)?Ids?$/, "");
  if (name === "actor") return "Person";
  if (!name || name === "entity") return key === "actorId" ? "Person" : "Record";
  return humanize(name);
}

function textOf(value: Json) {
  if (value === null) return "None";
  if (value === true) return "Yes";
  if (value === false) return "No";
  const text = primitive.safeParse(value);
  return text.success ? String(text.data) : JSON.stringify(value);
}

function genericFields(input: JsonObject, lookups: ProposalLookups) {
  const fields: ProposalField[] = [];
  const visit = (key: string, value: Json, prefix: string, ownLabel?: string): void => {
    const label = ownLabel ?? prefix + fieldLabel(key);
    const object = jsonObject.safeParse(value);
    const id = recordId.safeParse(value);
    const ref = typedRef.safeParse(value);
    const record = ref.data?.id ?? id.data;
    if (record) {
      fields.push({
        label,
        kind: "record",
        record: labelRecord(lookups, record),
        recordKind: "record",
      });
    } else if (Array.isArray(value)) {
      if (value.length === 0) fields.push({ label, kind: "text", text: "None", markdown: false });
      value.forEach((entry, index) =>
        visit(key.replace(/s$/, ""), entry, prefix, `${label} ${index + 1}`),
      );
    } else if (object.success)
      for (const [child, entry] of Object.entries(object.data))
        visit(child, entry, ownLabel ? `${ownLabel}: ` : prefix);
    else {
      const text = textOf(value);
      fields.push({
        label,
        kind: "text",
        text,
        markdown: text.includes("\n") || text.length > 120,
      });
    }
  };
  for (const [key, value] of Object.entries(input)) if (key !== "requestId") visit(key, value, "");
  return fields;
}

export function proposalRecordIds(action: ProposalAction): string[] {
  if (action.agentReview) return [];
  const ids = new Set<string>();
  const visit = (value: Json) => {
    const id = recordId.safeParse(value);
    const object = jsonObject.safeParse(value);
    if (id.success) ids.add(id.data);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (object.success) Object.values(object.data).forEach(visit);
  };
  Object.values(action.input).forEach(visit);
  return [...ids];
}

/** The task whose project the preview needs for a task change. */
export function proposalDetailTask(action: ProposalAction): string | undefined {
  const typed = typedAction(action);
  return typed?.tool === "update_task" ? typed.input.taskId : undefined;
}

function targetRecords(target: ProposalTarget): readonly ProposalRecord[] {
  if (target.type === "agent") return [];
  if (target.type === "generic")
    return target.fields.flatMap((field) => (field.kind === "record" ? [field.record] : []));
  const { type: _type, input: _input, ...fields } = target;
  const records: ProposalRecord[] = [];
  // SAFETY: every non-type/input property of TypedTarget is a TypedTargetField.
  for (const value of Object.values(fields) as TypedTargetField[]) {
    if (Array.isArray(value)) records.push(...value);
    else if (value instanceof Object) records.push(value);
  }
  return records;
}

const hasAccess = (target: ProposalTarget, access: "loading" | "hidden" | "deleted") =>
  targetRecords(target).some((record) => record.access === access);

export const proposalTargetLoading = (target: ProposalTarget) => hasAccess(target, "loading");
export const proposalTargetHidden = (target: ProposalTarget) => hasAccess(target, "hidden");

/** A record the proposal names is gone: approval cannot run, and the owner can only dismiss it. */
export function proposalTargetDeleted(target: ProposalTarget) {
  return hasAccess(target, "deleted");
}

function toolTitle(tool: string) {
  // SAFETY: hasOwn checked that the name is a key of mcpTools.
  return Object.hasOwn(mcpTools, tool) ? mcpTools[tool as keyof typeof mcpTools].title : tool;
}

function typedTarget(action: TypedAction, lookups: ProposalLookups): TypedTarget {
  // SAFETY: action.tool selects the matching builder for action.input.
  const build = typedTools[action.tool] as (
    input: TypedAction["input"],
    resolver: Resolver,
  ) => object;
  // SAFETY: build returns the exact preview fields for action.tool.
  return {
    type: action.tool,
    input: action.input,
    ...build(action.input, createResolver(lookups)),
  } as TypedTarget;
}

export function proposalTarget(action: ProposalAction, lookups: ProposalLookups) {
  if (action.agentReview) {
    const { name, instructions } = z
      .object({
        name: z.string().optional(),
        instructions: z.string().optional(),
      })
      .parse(action.input);
    return {
      type: "agent" as const,
      review: action.agentReview,
      name,
      instructions,
    };
  }
  const typed = typedAction(action);
  if (typed) return typedTarget(typed, lookups);
  return {
    type: "generic" as const,
    title: toolTitle(action.tool),
    fields: genericFields(action.input, lookups),
  };
}
