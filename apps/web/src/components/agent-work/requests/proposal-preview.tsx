import { permissionLabels } from "@substrate/contracts/access/levels";
import { hiddenConversation } from "@substrate/contracts/agent-work";
import { recordTypes } from "@substrate/contracts/records";
import { taskStatusLabels } from "@substrate/contracts/tasks";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import {
  proposalTargetDeleted,
  type ProposalField,
  type ProposalRecord,
  type ProposalTarget,
  type RecordKind,
  type RecordVerbKind,
} from "@/lib/agent-work/requests/proposal-target";

const hiddenText: Record<RecordKind, string> = {
  conversation: hiddenConversation,
  thread: "A thread you can't open",
  project: "A project you can't open",
  task: "A task you can't open",
  message: "A message you can't open",
  person: "Someone you can't see",
  record: "A record you can't open",
  interaction: "An interaction you can't open",
};

const deletedText: Record<RecordKind, string> = {
  conversation: "A deleted conversation",
  thread: "A deleted thread",
  project: "A deleted project",
  task: "A deleted task",
  message: "A deleted message",
  person: "A removed person",
  record: "A deleted record",
  interaction: "A deleted interaction",
};

type TaskChanges = Extract<ProposalTarget, { type: "update_task" }>["input"]["changes"];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-muted-foreground sm:w-24">{label}</dt>
      <dd className="min-w-0 flex-1 wrap-anywhere">{children}</dd>
    </div>
  );
}

function RecordField({
  label,
  record,
  kind,
}: {
  label: string;
  record: ProposalRecord;
  kind: RecordKind;
}) {
  return (
    <Field label={label}>
      <RecordName record={record} kind={kind} />
    </Field>
  );
}

function PreviewFields({ children }: { children: ReactNode }) {
  return <dl className="grid gap-1.5 text-sm">{children}</dl>;
}
function RecordName({ record, kind }: { record: ProposalRecord; kind: RecordKind }) {
  if (record.access === "loading")
    return (
      <span role="status" aria-label="Loading">
        <SkeletonText width="8rem" />
      </span>
    );
  if (record.access === "hidden")
    return <span className="text-muted-foreground">{hiddenText[kind]}</span>;
  if (record.access === "deleted")
    return <span className="text-muted-foreground">{deletedText[kind]}</span>;
  return record.link ? (
    <Link {...record.link} className="font-medium text-primary hover:underline">
      {record.label}
    </Link>
  ) : (
    <span className="font-medium">{record.label}</span>
  );
}

function TaskFields({
  fields,
  assignee,
}: {
  fields: TaskChanges;
  assignee: ProposalRecord | null;
}) {
  return (
    <>
      {fields.title !== undefined && <Field label="Title">{fields.title}</Field>}
      {fields.status !== undefined && (
        <Field label="Status">{taskStatusLabels[fields.status]}</Field>
      )}
      {fields.priority !== undefined && <Field label="Priority">{fields.priority}</Field>}
      {fields.assigneeActorId !== undefined && (
        <Field label="Assignee">
          {fields.assigneeActorId === null || !assignee ? (
            "No one"
          ) : (
            <RecordName record={assignee} kind="person" />
          )}
        </Field>
      )}
      {fields.dueDate !== undefined && <Field label="Due">{fields.dueDate ?? "No due date"}</Field>}
      {fields.description !== undefined && (
        <Field label="Description">
          {fields.description ? <MessageMarkdown body={fields.description} /> : "Empty"}
        </Field>
      )}
    </>
  );
}

function GenericValue({ field }: { field: ProposalField }) {
  if (field.kind === "record") return <RecordName record={field.record} kind={field.recordKind} />;
  return field.markdown ? <MessageMarkdown body={field.text} /> : field.text;
}

function AgentChange({ before, after }: { before?: string; after: string }) {
  return (
    <div className="grid gap-1 whitespace-pre-wrap">
      {before !== undefined && <del className="text-muted-foreground">− {before || "(empty)"}</del>}
      <ins className="no-underline">+ {after || "(empty)"}</ins>
    </div>
  );
}

export function ProposalPreview({ target }: { target: ProposalTarget }) {
  switch (target.type) {
    case "agent": {
      const { review, name, instructions } = target;
      const before = review.kind === "update" ? review : undefined;
      return (
        <PreviewFields>
          <Field label="Action">{before ? "Update agent" : "Create agent"}</Field>
          <Field label="Name">
            {name !== undefined && name !== before?.name ? (
              <AgentChange before={before?.name} after={name} />
            ) : (
              before?.name
            )}
          </Field>
          {instructions !== undefined && instructions !== before?.instructions && (
            <Field label="Instructions">
              <AgentChange before={before?.instructions} after={instructions} />
            </Field>
          )}
          {review.kind === "create" && (
            <>
              <Field label="Desktop">{review.deviceName}</Field>
              <Field label="Runtime">{review.harness} · Default model</Field>
              <Field label="Proactive">Off</Field>
            </>
          )}
        </PreviewFields>
      );
    }
    case "remove_message_attachments":
      return (
        <PreviewFields>
          <Field label="Action">Remove {target.input.attachments.length} message attachments</Field>
          <Field label="Attachments">
            <div className="grid gap-2">
              {target.input.attachments.map((item, index) => (
                <div key={`${item.messageId}:${item.attachmentId}`} className="grid gap-1">
                  {target.messages[index]?.access === "visible" && (
                    <>
                      <span className="font-medium">{item.filename}</span>
                      <span className="text-xs text-muted-foreground">
                        Attachment: {item.attachmentId}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Message: {item.messageId}
                      </span>
                    </>
                  )}
                  <RecordName record={target.messages[index]!} kind="message" />
                </div>
              ))}
            </div>
          </Field>
          <Field label="Effect">
            Detaches only these attachments. Message text, replies, other attachments and saved
            files stay. Shared bytes are not deleted.
          </Field>
        </PreviewFields>
      );
    case "reply":
      return (
        <div className="grid gap-2">
          <PreviewFields>
            <Field label="Action">{replyActionLabel(target)}</Field>
            {target.discussion ? (
              <RecordField label="Record" record={target.conversation} kind="record" />
            ) : (
              <RecordField label="Conversation" record={target.conversation} kind="conversation" />
            )}
            {target.thread && <RecordField label="Thread" record={target.thread} kind="thread" />}
          </PreviewFields>
          <blockquote className="rounded-lg border bg-inset px-3 py-2">
            <MessageMarkdown body={target.input.body} />
          </blockquote>
        </div>
      );
    case "move_messages":
      return (
        <PreviewFields>
          <Field label="Action">{moveActionLabels[target.input.to]}</Field>
          {target.thread && <RecordField label="Thread" record={target.thread} kind="thread" />}
          {target.destination && (
            <RecordField label="Move to" record={target.destination} kind="conversation" />
          )}
          <Field label="Access">
            The destination’s readers can see the moved messages. No members are added.
          </Field>
          <Field label="Messages">
            <div className="grid gap-1">
              {target.messages.map((message, index) => (
                <RecordName key={index} record={message} kind="message" />
              ))}
            </div>
          </Field>
        </PreviewFields>
      );
    case "create_task":
    case "update_task": {
      const creating = target.type === "create_task";
      let action: string;
      if (creating) action = target.parentTask ? "Create a subtask" : "Create a task";
      else action = target.destination ? "Move a task" : "Change a task";
      return (
        <PreviewFields>
          <Field label="Action">{action}</Field>
          {!creating && <RecordField label="Task" record={target.task} kind="task" />}
          <RecordField label="Project" record={target.project} kind="project" />
          {target.parentTask && (
            <RecordField label="Parent task" record={target.parentTask} kind="task" />
          )}
          {creating && target.sourceMessage && (
            <RecordField label="From message" record={target.sourceMessage} kind="message" />
          )}
          {!creating && target.destination && (
            <RecordField label="Move to" record={target.destination} kind="project" />
          )}
          <TaskFields
            fields={creating ? target.input : target.input.changes}
            assignee={target.assignee}
          />
        </PreviewFields>
      );
    }
    case "delete_records":
      return (
        <PreviewFields>
          <Field label="Action">
            Delete {target.records.length}{" "}
            {recordTypes[target.input.recordType][
              target.records.length === 1 ? "label" : "plural"
            ].toLowerCase()}
          </Field>
          <Field label="Records">
            <div className="grid gap-1">
              {target.records.map((record, index) => (
                <RecordName key={target.input.recordIds[index]} record={record} kind="record" />
              ))}
            </div>
          </Field>
          {/* A deletion that can no longer run has no effect to describe. */}
          {!proposalTargetDeleted(target) && (
            <Field label="Effect">{deleteEffects[target.input.recordType]}</Field>
          )}
        </PreviewFields>
      );
    case "archive_record":
      return (
        <PreviewFields>
          <Field label="Action">{archiveActionLabel(target.kind, target.input.archived)}</Field>
          <RecordField
            label={recordLabels[target.kind ?? "record"]}
            record={target.record}
            kind={target.kind ?? "record"}
          />
        </PreviewFields>
      );
    case "share_record":
      return (
        <AccessPreview
          action={target.input.level ? "Share a record" : "Remove access to a record"}
          record={target.record}
          person={target.person}
          access={target.input.level ? permissionLabels[target.input.level] : undefined}
        />
      );
    case "assign_crm_owner":
      return (
        <AccessPreview
          action="Make someone responsible for a record"
          record={target.record}
          person={target.person}
          access={
            target.input.accessDecision === "keep_restricted"
              ? "Don't share the record"
              : "Only if they can already open it"
          }
        />
      );
    case "generic":
      return (
        <PreviewFields>
          <Field label="Action">{target.title}</Field>
          {target.fields.map((field, index) => (
            <Field key={index} label={field.label}>
              <GenericValue field={field} />
            </Field>
          ))}
        </PreviewFields>
      );
  }
}

function AccessPreview({
  action,
  record,
  person,
  access,
}: {
  action: string;
  record: ProposalRecord;
  person: ProposalRecord;
  access?: ReactNode;
}) {
  return (
    <PreviewFields>
      <Field label="Action">{action}</Field>
      <RecordField label="Record" record={record} kind="record" />
      <RecordField label="Person" record={person} kind="person" />
      {access && <Field label="Access">{access}</Field>}
    </PreviewFields>
  );
}

function replyActionLabel(target: Extract<ProposalTarget, { type: "reply" }>) {
  if (target.discussion) return "Post in a record's discussion";
  return target.thread ? "Reply in a thread" : "Post a message";
}

const moveActionLabels = {
  thread: "Move messages into a thread",
  top_level: "Move messages to a conversation's top level",
  new_thread: "Start a new thread with these messages; the earliest one starts it",
  channel: "Move these threads, with all their replies, to another conversation",
};

const recordLabels: Record<RecordVerbKind, string> = {
  task: "Task",
  project: "Project",
  interaction: "Interaction",
  record: "Record",
};

const deleteEffects = {
  task: "Permanently deletes these tasks and their subtasks.",
  project: "Permanently deletes these projects and all their tasks.",
  contact_interaction: "Permanently deletes these interactions.",
  file: "Permanently deletes these saved files. Copies attached elsewhere remain.",
  file_folder: "Permanently deletes these empty folders.",
  table: "Permanently deletes these tables and all their rows.",
  interface: "Permanently deletes these interfaces and all their versions.",
};

function archiveActionLabel(kind: RecordVerbKind | null, archived: boolean) {
  if (kind === "project")
    return archived
      ? "Archive a project and make its tasks read-only"
      : "Restore an archived project";
  return archived ? "Archive a record" : "Restore a record";
}
