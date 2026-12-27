import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { ProposalAction } from "@substrate/contracts/agent-work";
import {
  contextEntityTypes,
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
  | "record";

export interface ProposalLookups {
  organizationId: string;
  table?: Pick<ToolInput<"update_custom_tables">, "columns" | "rules">;
  label: (id: string) => RecordLabel | null | undefined;
  project: (projectId: string) => ProposalProject | null | undefined;
  /** The records the proposal names that were deleted since, from the request view. */
  deletedIds?: readonly string[];
}

type ProposalField =
  | { label: string; kind: "text"; text: string; markdown: boolean }
  | { label: string; kind: "record"; record: ProposalRecord; recordKind: RecordKind };

/** What a generic record verb acts on, once its record's label is known. */
export type RecordVerbKind = "task" | "project" | "record";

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
  // People, task links and contact details have no page of their own.
  const entityType = contextEntityTypes.find((type) => type === label.type);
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
  const optional = (id: string | null | undefined, types: readonly RecordLabelType[]) =>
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
  return "record";
}

const toolTargetTypes = (tool: "archive_records" | "share_records"): readonly RecordLabelType[] =>
  mcpTools[tool].targets
    .flatMap((target) => target.type)
    .map((type): RecordLabelType => (type === "channel" ? "conversation" : type));

const targetTypes = {
  archive_records: toolTargetTypes("archive_records"),
  share_records: toolTargetTypes("share_records"),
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
  create_tasks: (batch: ToolInput<"create_tasks">, { record, optional, child }: Resolver) => ({
    entries: batch.records.map((input) => {
      const project = record(input.projectId, ["project"]);
      return {
        input,
        project,
        parentTask: child(
          project,
          input.parentTaskId,
          (label) => label.type === "task" && label.location === input.projectId,
        ),
        sourceMessage: optional(input.sourceMessageId, ["message"]),
        assignee: optional(input.assigneeActorId, ["actor"]),
      };
    }),
  }),
  update_tasks: (batch: ToolInput<"update_tasks">, { lookups, record, optional }: Resolver) => ({
    entries: batch.updates.map((input) => {
      const { recordId: taskId, changes } = input;
      const taskLabel = lookups.label(taskId);
      let detail: ProposalProject | null | undefined = null;
      if (taskLabel === undefined) detail = undefined;
      else if (taskLabel?.type === "task" && taskLabel.location)
        detail = lookups.project(taskLabel.location);
      const parentId = detail?.tasks.find((entry) => entry.entityId === taskId)?.parentTaskEntityId;
      return {
        input,
        task: record(taskId, ["task"]),
        project: resolve(detail, (project) => ({
          access: "visible",
          label: project.project.name,
          link: workLink(lookups.organizationId, project.project.entityId),
        })),
        parentTask:
          detail && parentId ? parentRecord(lookups.organizationId, detail, parentId) : null,
        parentChanged: changes.parentTaskId !== undefined || changes.projectId !== undefined,
        proposedParentTask: optional(changes.parentTaskId, ["task"]),
        assignee: optional(changes.assigneeActorId, ["actor"]),
        destination: optional(changes.projectId, ["project"]),
      };
    }),
  }),
  delete_records: (input: ToolInput<"delete_records">, { record }: Resolver) => ({
    records: input.recordIds.map((id) => record(id, [input.recordType])),
  }),
  archive_records: (input: ToolInput<"archive_records">, { lookups, record }: Resolver) => ({
    entries: input.recordIds.map((id) => ({
      kind: verbKind(lookups, id) ?? null,
      record: record(id, targetTypes.archive_records),
    })),
  }),
  share_records: (input: ToolInput<"share_records">, { record }: Resolver) => ({
    entries: (
      input.updates ?? [
        {
          recordId: input.recordId!,
          actorId: input.actorId!,
          level: input.level!,
        },
      ]
    ).map((input) => ({
      input,
      record: record(input.recordId, targetTypes.share_records),
      person: record(input.actorId, ["actor"]),
    })),
  }),
  attach_files: (input: ToolInput<"attach_files">, { record }: Resolver) => ({
    entries: (
      input.records ?? [
        {
          recordId: input.recordId!,
          file: input.file!,
        },
      ]
    ).map((input) => {
      let source: ProposalRecord | null = null;
      if (input.file.type === "message_attachment")
        source = record(input.file.messageId, ["message"]);
      else if (input.file.type !== "uploaded_file") source = record(input.file.recordId);
      return { input, record: record(input.recordId), source };
    }),
  }),
};

type TypedTool = keyof typeof typedTools;
type TypedAction = { [K in TypedTool]: { tool: K; input: ToolInput<K> } }[TypedTool];
type TypedTarget = {
  [K in TypedTool]: { type: K; input: ToolInput<K> } & ReturnType<(typeof typedTools)[K]>;
}[TypedTool];
// A proposal stores the call without its retry key. Parse the full schema so transforms
// (including shared patches) run just as they do for execution; never change the stored call.
const previewRequestId = "00000000-0000-4000-8000-000000000000";

function normalizedInput(action: ProposalAction) {
  if (!Object.hasOwn(mcpTools, action.tool)) return action.input;
  // SAFETY: hasOwn checked that the name is a key of mcpTools.
  const schema = mcpTools[action.tool as keyof typeof mcpTools].input;
  const parsed = schema.safeParse({ ...action.input, requestId: previewRequestId });
  if (!parsed.success) return action.input;
  const json = jsonObject.safeParse(parsed.data);
  if (!json.success) return action.input;
  const { requestId: _requestId, ...input } = json.data;
  return input;
}

function typedAction(action: ProposalAction): TypedAction | null {
  if (!Object.hasOwn(typedTools, action.tool)) return null;
  // SAFETY: hasOwn checked that the name is a key of typedTools.
  const tool = action.tool as TypedTool;
  const parsed = mcpTools[tool].input.safeParse({ ...action.input, requestId: previewRequestId });
  if (!parsed.success) return null;
  if (tool === "reply" && !("to" in parsed.data && parsed.data.to)) return null;
  const { requestId: _requestId, ...input } = parsed.data;
  // SAFETY: the input was parsed with the schema of the same tool.
  return { tool, input } as TypedAction;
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
  if (!name || name === "entity") return "Record";
  return humanize(name);
}

function textOf(value: Json) {
  if (value === null) return "None";
  if (value === true) return "Yes";
  if (value === false) return "No";
  const text = primitive.safeParse(value);
  return text.success ? String(text.data) : JSON.stringify(value);
}

function tableLabels(input: ToolInput<"update_custom_tables">, table: ProposalLookups["table"]) {
  const names = new Map<string, string>();
  for (const column of input.columns ?? table?.columns ?? []) {
    names.set(column.id, column.name);
    if ("options" in column) for (const option of column.options) names.set(option.id, option.name);
  }
  for (const item of [
    ...(input.rules ?? table?.rules ?? []),
    ...(input.actions ?? []),
    ...(input.views ?? []),
  ]) {
    names.set(item.id, item.name);
  }
  return names;
}

export function proposalTable(action: ProposalAction) {
  if (action.tool !== "update_custom_tables") return;
  return mcpTools.update_custom_tables.input.safeParse({
    ...action.input,
    requestId: previewRequestId,
  }).data;
}

function genericFields(input: JsonObject, lookups: ProposalLookups, names?: Map<string, string>) {
  const fields: ProposalField[] = [];
  const visit = (key: string, value: Json, prefix: string, ownLabel?: string): void => {
    if (names && ["id", "expectedSchemaVersion"].includes(key)) return;
    const label = ownLabel ?? prefix + (names?.get(key) ?? fieldLabel(key));
    const object = jsonObject.safeParse(value);
    const id = recordId.safeParse(value);
    const ref = typedRef.safeParse(value);
    const record = ref.data?.id ?? id.data;
    const schemaValue = names && !["tableId", "targetTableId"].includes(key);
    if (record && schemaValue) {
      fields.push({ label, kind: "text", text: names.get(record) ?? record, markdown: false });
    } else if (record) {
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
        markdown: !names && (text.includes("\n") || text.length > 120),
      });
    }
  };
  if (names && input.tableId) visit("tableId", input.tableId, "");
  for (const [key, value] of Object.entries(input)) {
    if (key === "requestId" || (names && key === "tableId")) continue;
    visit(key, value, "");
  }
  return fields;
}

export function proposalRecordIds(action: ProposalAction): string[] {
  if (action.agentReview) return [];
  const typed = typedAction(action);
  if (typed?.tool === "remove_message_attachments")
    return [...new Set(typed.input.attachments.map((entry) => entry.messageId))];
  if (typed?.tool === "attach_files") {
    const records = typed.input.records ?? [
      {
        recordId: typed.input.recordId!,
        file: typed.input.file!,
      },
    ];
    return [
      ...new Set(
        records.flatMap(({ recordId, file }) => [
          recordId,
          ...(file.type === "uploaded_file"
            ? []
            : [file.type === "message_attachment" ? file.messageId : file.recordId]),
        ]),
      ),
    ];
  }
  const table = proposalTable(action);
  if (table)
    return [
      ...new Set(
        (table.updates ?? [table]).flatMap((table) => [
          ...(table.tableId ? [table.tableId] : []),
          ...(table.columns ?? []).flatMap((column) =>
            column.type === "record" && column.targetTableId ? [column.targetTableId] : [],
          ),
        ]),
      ),
    ];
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

/** The tasks whose projects the preview needs for task changes. */
export function proposalDetailTasks(action: ProposalAction): string[] {
  const typed = typedAction(action);
  return typed?.tool === "update_tasks" ? typed.input.updates.map((update) => update.recordId) : [];
}

function targetRecords(target: ProposalTarget): readonly ProposalRecord[] {
  if (target.type === "agent") return [];
  if (target.type === "generic")
    return target.fields.flatMap((field) => (field.kind === "record" ? [field.record] : []));
  if (target.type === "create_tasks")
    return target.entries.flatMap((entry) =>
      [entry.project, entry.parentTask, entry.sourceMessage, entry.assignee].filter(
        (record) => record !== null,
      ),
    );
  if (target.type === "update_tasks")
    return target.entries.flatMap((entry) =>
      [
        entry.task,
        entry.project,
        entry.parentTask,
        entry.proposedParentTask,
        entry.assignee,
        entry.destination,
      ].filter((record) => record !== null),
    );
  if (target.type === "archive_records") return target.entries.map((entry) => entry.record);
  if (target.type === "share_records")
    return target.entries.flatMap((entry) => [entry.record, entry.person]);
  if (target.type === "attach_files")
    return target.entries.flatMap((entry) =>
      entry.source ? [entry.record, entry.source] : [entry.record],
    );
  const { type: _type, input: _input, ...fields } = target;
  const records: ProposalRecord[] = [];
  for (const value of Object.values(fields)) {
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
  const table = proposalTable(action);
  return {
    type: "generic" as const,
    title: toolTitle(action.tool),
    fields: genericFields(
      normalizedInput(action),
      lookups,
      table && tableLabels(table, lookups.table),
    ),
  };
}
