import { permissionLabels } from "../../../access/levels";
import { recordTypes } from "../../../records/registry";
import { taskStatusLabels, type TaskPriority } from "../../../tasks/status";
import {
  archiveActionLabels,
  deleteEffects,
  moveActionLabels,
  recordVerbLabels,
  replyActionLabel,
  restoreActionLabels,
} from "./proposal-labels";
import type { ProposalRecord, ProposalTarget, RecordKind } from "./proposal-target";

/** One value in a proposal preview row. */
export type PreviewValue<L> =
  | { kind: "text"; text: string; markdown?: boolean }
  | { kind: "record"; record: ProposalRecord<L>; recordKind: RecordKind }
  | {
      kind: "records";
      records: { key: string; record: ProposalRecord<L> }[];
      recordKind: RecordKind;
    };

export type PreviewRow<L> = { label: string; value: PreviewValue<L> };

/** What an approval would do: labelled rows, and for a reply the message it would post. */
export type ProposalPreviewModel<L> = { rows: PreviewRow<L>[]; quote?: string };

type TaskChanges = Partial<{
  title: string;
  description: string;
  status: keyof typeof taskStatusLabels;
  priority: TaskPriority;
  assigneeActorId: string | null;
  dueDate: string | null;
}>;

const text = <L>(label: string, value: string, markdown?: boolean): PreviewRow<L> => ({
  label,
  value: { kind: "text", text: value, markdown },
});

const record = <L>(
  label: string,
  value: ProposalRecord<L> | null | undefined,
  recordKind: RecordKind,
): PreviewRow<L>[] =>
  value ? [{ label, value: { kind: "record", record: value, recordKind } }] : [];

function taskRows<L>(fields: TaskChanges, assignee: ProposalRecord<L> | null): PreviewRow<L>[] {
  const rows: PreviewRow<L>[] = [];
  if (fields.title !== undefined) rows.push(text("Title", fields.title));
  if (fields.status !== undefined) rows.push(text("Status", taskStatusLabels[fields.status]));
  if (fields.priority !== undefined) rows.push(text("Priority", fields.priority));
  if (fields.assigneeActorId !== undefined)
    rows.push(
      ...(fields.assigneeActorId === null || !assignee
        ? [text<L>("Assignee", "No one")]
        : record("Assignee", assignee, "person")),
    );
  if (fields.dueDate !== undefined) rows.push(text("Due", fields.dueDate ?? "No due date"));
  if (fields.description !== undefined)
    rows.push(
      fields.description
        ? text("Description", fields.description, true)
        : text("Description", "Empty"),
    );
  return rows;
}

function accessRows<L>(
  action: string,
  target: { record: ProposalRecord<L>; person: ProposalRecord<L> },
  access?: string,
): PreviewRow<L>[] {
  return [
    text("Action", action),
    ...record("Record", target.record, "record"),
    ...record("Person", target.person, "person"),
    ...(access ? [text<L>("Access", access)] : []),
  ];
}

/** The rows a proposal's preview shows, in order. */
export function proposalPreview<L>(target: ProposalTarget<L>): ProposalPreviewModel<L> {
  switch (target.type) {
    case "reply":
      return {
        rows: [
          text("Action", replyActionLabel(target)),
          ...(target.discussion
            ? record("Record", target.conversation, "record")
            : record("Conversation", target.conversation, "conversation")),
          ...record("Thread", target.thread, "thread"),
        ],
        quote: target.input.body,
      };
    case "move_messages":
      return {
        rows: [
          text("Action", moveActionLabels[target.input.to]),
          ...record("Thread", target.thread, "thread"),
          ...record("Move to", target.destination, "conversation"),
          {
            label: "Messages",
            value: {
              kind: "records",
              records: target.messages.map((message, index) => ({
                key: String(index),
                record: message,
              })),
              recordKind: "message",
            },
          },
        ],
      };
    case "create_task":
      return {
        rows: [
          text("Action", target.parentTask ? "Create a subtask" : "Create a task"),
          ...record("Project", target.project, "project"),
          ...record("Parent task", target.parentTask, "task"),
          ...record("From message", target.sourceMessage, "message"),
          ...taskRows(target.input, target.assignee),
        ],
      };
    case "update_task":
      return {
        rows: [
          text("Action", target.destination ? "Move a task" : "Change a task"),
          ...record("Task", target.task, "task"),
          ...record("Project", target.project, "project"),
          ...record("Parent task", target.parentTask, "task"),
          ...record("Move to", target.destination, "project"),
          ...taskRows(target.input.changes, target.assignee),
        ],
      };
    case "delete_records": {
      const count = target.records.length;
      const noun = recordTypes[target.input.recordType][count === 1 ? "label" : "plural"];
      return {
        rows: [
          text("Action", `Delete ${count} ${noun.toLowerCase()}`),
          {
            label: "Records",
            value: {
              kind: "records",
              records: target.records.map((entry, index) => ({
                key: target.input.recordIds[index] ?? String(index),
                record: entry,
              })),
              recordKind: "record",
            },
          },
          text("Effect", deleteEffects[target.input.recordType]),
        ],
      };
    }
    case "archive_record": {
      const kind = target.kind ?? "record";
      return {
        rows: [
          text(
            "Action",
            target.input.archived ? archiveActionLabels[kind] : restoreActionLabels[kind],
          ),
          ...record(recordVerbLabels[kind], target.record, kind),
        ],
      };
    }
    case "share_record":
      return {
        rows: accessRows(
          target.input.level ? "Share a record" : "Remove access to a record",
          target,
          target.input.level ? permissionLabels[target.input.level] : undefined,
        ),
      };
    case "assign_crm_owner":
      return {
        rows: accessRows(
          "Make someone responsible for a record",
          target,
          target.input.accessDecision === "keep_restricted"
            ? "Don't share the record"
            : "Only if they can already open it",
        ),
      };
    case "generic":
      return {
        rows: [
          text("Action", target.title),
          ...target.fields.map((field): PreviewRow<L> =>
            field.kind === "record"
              ? {
                  label: field.label,
                  value: { kind: "record", record: field.record, recordKind: field.recordKind },
                }
              : text(field.label, field.text, field.markdown),
          ),
        ],
      };
  }
}
