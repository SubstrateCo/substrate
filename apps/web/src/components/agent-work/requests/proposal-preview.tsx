import { permissionLabels } from "@substrate/contracts/access/levels";
import { hiddenConversation } from "@substrate/contracts/agent-work";
import type { FileSource } from "@substrate/contracts/files/attachments";
import { recordTypes } from "@substrate/contracts/records";
import { taskStatusLabels } from "@substrate/contracts/tasks";

import { Link } from "@tanstack/react-router";

import { PropertyRows, type PropertyRow } from "../work-ui";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import {
  proposalTargetDeleted,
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
};

const deletedText: Record<RecordKind, string> = {
  conversation: "A deleted conversation",
  thread: "A deleted thread",
  project: "A deleted project",
  task: "A deleted task",
  message: "A deleted message",
  person: "A removed person",
  record: "A deleted record",
};

const moveActionLabels = {
  thread: "Move messages into a thread",
  top_level: "Move messages to a conversation's top level",
  new_thread: "Start a new thread with these messages; the earliest one starts it",
  channel: "Move these threads, with all their replies, to another conversation",
};

const recordLabels: Record<RecordVerbKind, string> = {
  task: "Task",
  project: "Project",
  record: "Record",
};

const deleteEffects = {
  task: "Permanently deletes these tasks and their subtasks.",
  project: "Permanently deletes these projects and all their tasks.",
  file: "Permanently deletes these saved files. Copies attached elsewhere remain.",
  file_folder: "Permanently deletes these empty folders.",
  table: "Permanently deletes these tables and all their rows.",
  interface: "Permanently deletes these interfaces and all their versions.",
};

type TaskChanges = Extract<
  ProposalTarget,
  { type: "update_tasks" }
>["input"]["updates"][number]["changes"];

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

const rec = (record: ProposalRecord, kind: RecordKind) => (
  <RecordName record={record} kind={kind} />
);

function attachmentSelection(file: FileSource, source: ProposalRecord | null) {
  if ("attachmentId" in file) return file.attachmentId;
  if (file.type === "uploaded_file") return file.fileId;
  return source && rec(source, "record");
}

function AgentChange({ before, after }: { before?: string; after: string }) {
  return (
    <div className="grid gap-1 whitespace-pre-wrap">
      {before !== undefined && <del className="text-muted-foreground">− {before || "(empty)"}</del>}
      <ins className="no-underline">+ {after || "(empty)"}</ins>
    </div>
  );
}

function taskRows(fields: TaskChanges, assignee: ProposalRecord | null): PropertyRow[] {
  return [
    fields.title !== undefined && ["Title", fields.title],
    fields.status !== undefined && ["Status", taskStatusLabels[fields.status]],
    fields.priority !== undefined && ["Priority", fields.priority],
    fields.assigneeActorId !== undefined && [
      "Assignee",
      fields.assigneeActorId === null || !assignee ? "No one" : rec(assignee, "person"),
    ],
    fields.dueDate !== undefined && ["Due", fields.dueDate ?? "No due date"],
    fields.labelIds !== undefined && ["Labels", fields.labelIds.join(", ") || "None"],
    fields.description !== undefined && [
      "Description",
      fields.description ? <MessageMarkdown body={fields.description} /> : "Empty",
    ],
  ];
}

export function ProposalPreview({ target }: { target: ProposalTarget }) {
  switch (target.type) {
    case "agent": {
      const { review, name, instructions } = target;
      const before = review.kind === "update" ? review : undefined;
      return (
        <PropertyRows
          rows={[
            ["Action", before ? "Update agent" : "Create agent"],
            [
              "Name",
              name !== undefined && name !== before?.name ? (
                <AgentChange before={before?.name} after={name} />
              ) : (
                before?.name
              ),
            ],
            instructions !== undefined &&
              instructions !== before?.instructions && [
                "Instructions",
                <AgentChange key="i" before={before?.instructions} after={instructions} />,
              ],
            review.kind === "create" && ["Desktop", review.deviceName],
            review.kind === "create" && ["Runtime", `${review.harness} · Default model`],
            review.kind === "create" && ["Proactive", "Off"],
          ]}
        />
      );
    }
    case "remove_message_attachments":
      return (
        <PropertyRows
          rows={[
            ["Action", `Remove ${target.input.attachments.length} message attachments`],
            [
              "Attachments",
              <div key="a" className="grid gap-2">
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
                    {rec(target.messages[index]!, "message")}
                  </div>
                ))}
              </div>,
            ],
            [
              "Effect",
              "Detaches only these attachments. Message text, replies, other attachments and saved files stay. Shared bytes are not deleted.",
            ],
          ]}
        />
      );
    case "reply": {
      let action = target.thread ? "Reply in a thread" : "Post a message";
      if (target.discussion) action = "Post in a record's discussion";
      return (
        <div className="grid gap-2">
          <PropertyRows
            rows={[
              ["Action", action],
              [
                target.discussion ? "Record" : "Conversation",
                rec(target.conversation, target.discussion ? "record" : "conversation"),
              ],
              target.thread && ["Thread", rec(target.thread, "thread")],
            ]}
          />
          <blockquote className="rounded-lg border bg-inset px-3 py-2">
            <MessageMarkdown body={target.input.body} />
          </blockquote>
        </div>
      );
    }
    case "move_messages":
      return (
        <PropertyRows
          rows={[
            ["Action", moveActionLabels[target.input.to]],
            target.thread && ["Thread", rec(target.thread, "thread")],
            target.destination && ["Move to", rec(target.destination, "conversation")],
            [
              "Access",
              "The destination’s readers can see the moved messages. No members are added.",
            ],
            [
              "Messages",
              <div key="m" className="grid gap-1">
                {target.messages.map((message, index) => (
                  <RecordName key={index} record={message} kind="message" />
                ))}
              </div>,
            ],
          ]}
        />
      );
    case "create_tasks":
      return (
        <div className="grid gap-4">
          {target.entries.map((entry, index) => (
            <PropertyRows
              key={index}
              rows={[
                ["Action", entry.parentTask ? "Create a subtask" : "Create a task"],
                ["Project", rec(entry.project, "project")],
                entry.parentTask && ["Parent task", rec(entry.parentTask, "task")],
                entry.sourceMessage && ["From message", rec(entry.sourceMessage, "message")],
                ...taskRows(entry.input, entry.assignee),
              ]}
            />
          ))}
        </div>
      );
    case "update_tasks": {
      return (
        <div className="grid gap-4">
          {target.entries.map((entry) => (
            <PropertyRows
              key={entry.input.recordId}
              rows={[
                ["Action", entry.parentChanged ? "Move a task" : "Change a task"],
                ["Task", rec(entry.task, "task")],
                ["Project", rec(entry.project, "project")],
                entry.parentTask && ["Current parent task", rec(entry.parentTask, "task")],
                entry.parentChanged && [
                  "New parent task",
                  entry.proposedParentTask
                    ? rec(entry.proposedParentTask, "task")
                    : "None (top level)",
                ],
                entry.destination && ["Move to", rec(entry.destination, "project")],
                ...taskRows(entry.input.changes, entry.assignee),
              ]}
            />
          ))}
        </div>
      );
    }
    case "delete_records": {
      const noun =
        recordTypes[target.input.recordType][
          target.records.length === 1 ? "label" : "plural"
        ].toLowerCase();
      return (
        <PropertyRows
          rows={[
            ["Action", `Delete ${target.records.length} ${noun}`],
            [
              "Records",
              <div key="r" className="grid gap-1">
                {target.records.map((record, index) => (
                  <RecordName key={target.input.recordIds[index]} record={record} kind="record" />
                ))}
              </div>,
            ],
            !proposalTargetDeleted(target) && ["Effect", deleteEffects[target.input.recordType]],
          ]}
        />
      );
    }
    case "archive_records": {
      return (
        <div className="grid gap-4">
          {target.entries.map((entry, index) => {
            let action = target.input.archived ? "Archive a record" : "Restore a record";
            if (entry.kind === "project")
              action = target.input.archived
                ? "Archive a project and make its tasks read-only"
                : "Restore an archived project";
            const kind = entry.kind ?? "record";
            return (
              <PropertyRows
                key={target.input.recordIds[index]}
                rows={[
                  ["Action", action],
                  [recordLabels[kind], rec(entry.record, kind)],
                ]}
              />
            );
          })}
        </div>
      );
    }
    case "share_records":
      return (
        <div className="grid gap-4">
          {target.entries.map((entry) => (
            <PropertyRows
              key={`${entry.input.recordId}:${entry.input.actorId}`}
              rows={[
                ["Action", entry.input.level ? "Share a record" : "Remove access to a record"],
                ["Record", rec(entry.record, "record")],
                ["Person", rec(entry.person, "person")],
                entry.input.level && ["Access", permissionLabels[entry.input.level]],
              ]}
            />
          ))}
        </div>
      );
    case "attach_files":
      return (
        <div className="grid gap-4">
          {target.entries.map((entry) => (
            <PropertyRows
              key={`${entry.input.recordId}:${JSON.stringify(entry.input.file)}`}
              rows={[
                ["Action", "Attach a file"],
                ["Record", rec(entry.record, "record")],
                [
                  "From",
                  entry.source
                    ? rec(
                        entry.source,
                        entry.input.file.type === "message_attachment" ? "message" : "record",
                      )
                    : "Private agent upload",
                ],
                entry.record.access === "visible" &&
                  (!entry.source || entry.source.access === "visible") && [
                    "File",
                    attachmentSelection(entry.input.file, entry.source),
                  ],
                [
                  "Access",
                  "Everyone who can open the destination record can open this file. Source access is not required.",
                ],
              ]}
            />
          ))}
        </div>
      );
    case "generic":
      return (
        <PropertyRows
          rows={[
            ["Action", target.title],
            ...target.fields.map((field): PropertyRow => {
              if (field.kind === "record")
                return [field.label, rec(field.record, field.recordKind)];
              return [
                field.label,
                field.markdown ? <MessageMarkdown body={field.text} /> : field.text,
              ];
            }),
          ]}
        />
      );
  }
}
