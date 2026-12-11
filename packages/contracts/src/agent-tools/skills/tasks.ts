import type { HarnessSkill } from "../../harness-runtime/local.ts";
import type { AppGuide } from "./guide.ts";

const tasksSkill: HarnessSkill = {
  id: "substrate-tasks",
  name: "substrate-tasks",
  description:
    "Use when creating, updating, assigning or discussing Substrate tasks and projects. Covers statuses, priorities, assignment, subtasks, source messages, shared discussions and bulk changes.",
  content: `# Substrate tasks

## Status

| Status | Use when |
| --- | --- |
| \`not_started\` | Nobody has started the work. This is the default. |
| \`in_progress\` | Someone is working on it now. |
| \`in_review\` | The work is done and waits for someone to check it. |
| \`completed\` | The work is done and accepted. |
| \`canceled\` | The work will not be done. Explain why in its discussion. |

Set \`completed\` only when the work is really finished. If someone must check it first, use \`in_review\`.

## Priority

\`none\` (default), \`low\`, \`medium\`, \`high\`, \`urgent\`. Preserve a priority your owner explicitly requests, including \`urgent\`; do not downgrade it based on your own assessment. When your owner leaves priority to you, use \`urgent\` only when the work blocks other people now. Do not raise a priority without a reason. Say the reason in its discussion.

## Assignment

- Only humans can be assigned. Do not assign a task to yourself or another agent.
- For your owner ("mine", "on my plate", "I will take it"), set \`assigneeActorId: "owner"\`. No lookup is needed.
- For anyone else:
  1. Call \`list_assignees\` with the project ID and part of the name.
  2. One match: use its \`id\` as \`assigneeActorId\`.
  3. Several matches: do not choose one. Ask your owner which person they mean.
  4. No match: create the task unassigned, and say so in your reply.
- A match with \`assignable: false\` cannot open the project yet. Share the project with them first (\`share_record\` with the project ID), when your owner asked for that, then assign.

## Finding tasks

- \`list_tasks\` without \`projectId\` reads every active project in one call. Do not loop over projects.
- Your owner's tasks: \`assigneeActorId: "owner"\`. Your own: \`"me"\`.
- Overdue tasks: \`dueBefore\` set to today, with \`statuses\` \`not_started\`, \`in_progress\` and \`in_review\`. Each task names its project.
- Tasks due in a period, such as this week: \`dueFrom\` (the first day) and \`dueBefore\` (the day after the last). A task without a due date matches neither.
- Work finished or changed since a time, such as "what did we finish this week": \`updatedSince\`, with \`statuses\` \`completed\` for finished work. Any change to a task counts, so say "changed" unless the status tells you more.
- Important work: \`priorities\`, such as \`["urgent", "high"]\`.
- Filters combine. One call answers "my urgent tasks due this week"; do not read every task and filter it yourself.
- Follow-ups of a customer record: \`sourceRecordId\` set to the record.
- Archived tasks are left out. Set \`archived: "archived"\` to list only them, or \`"all"\` for both.

## Creating tasks

- Write a short title that starts with a verb, for example "Write launch checklist".
- Put context, links and acceptance criteria in the description. It accepts Markdown.
- If the task comes from a message, set \`sourceMessageId\`, as the substrate-records skill says.
- For a bug report or work already discussed in a channel, also set \`useSourceThreadAsDiscussion: true\`. The task's main discussion is then that channel thread; a source reply selects its root. Choose this on create only: it cannot be changed or removed later. Do not use it for a private chat or a record discussion. Without this flag, the source stays context and the task has its own discussion.
- The source message's files, such as a screenshot in a bug report, then show on the task in \`sourceAttachments\` for readers who can open the message. Check them with \`read_file\` to describe the problem; do not ask for the file again.
- \`attach_file\` with the task ID shares a message's file with everyone who can open the task. Use it only when your owner asks to attach the file to the task. It runs only in interactive turns.
- For a follow-up on a customer record, such as "follow up with Acme next week", set \`sourceRecordId\` to the contact, company, deal or interaction instead of \`sourceMessageId\`. The task then shows as that record's follow-up.
- For a subtask, set \`parentTaskId\`. A subtask must be in the same project as its parent.
- Before you create a task in an existing project, look for an existing one with the same work: one \`search\` call with \`type: "task"\` and one distinctive word covers titles and descriptions. One search is enough, also for several new tasks. If you find one, tell your owner instead of creating a duplicate. Skip this check for subtasks of a task you have read, and for tasks in a project you created in this turn.

## Updating tasks

- \`update_task\` changes only the fields you supply and returns the updated task. Check the result.
- For several tasks, use \`update_tasks { requestId, updates: [{ taskId, changes }] }\` instead of one call per task. Select explicit IDs with search or list_tasks first, including all pages needed. Each task takes the same changes as update_task; for example, give each selected task \`changes: { dueDate: "2026-12-11", assigneeActorId: "owner" }\`.
- A batch takes 1 to 100 distinct task IDs and succeeds completely or changes nothing. Patches run in input order; the result's \`tasks\` contains final details in that order. Reuse requestId only for identical input; after correcting a failed batch, use a new requestId. More than 100 tasks need separate batches, which are not atomic together.
- Null removes the assignee or the due date.
- \`labelIds\` replaces a task's selected labels; \`[]\` clears them. Read the project's \`taskLabels\` for valid IDs. Changing project clears labels on the task and all subtasks; supplied \`labelIds\` apply to the root in the destination.
- To move a task, set \`changes.projectId\`, \`changes.parentTaskId\` or both in \`update_task\`. Its subtasks move with it. A task moved to another project without a parent becomes a top-level task there; \`parentTaskId: null\` makes a subtask top level.
- To add information, use the task's shared discussion. Change the description only to correct it, because \`update_task\` replaces the whole description.

## Projects

- \`get_record { recordId }\` returns a project's \`yourLevel\`, \`members\` and \`archived\` in \`detail\`. The write tools check access themselves and say what is missing, so do not read a project only to check access before a change.
- An archived project and its tasks are read-only. \`list_projects\` leaves archived projects out unless you set \`archived\`.
- \`create_project\` creates a project as yourself. Look for an existing one with \`search\` and \`type: "project"\` first.
- \`create_project\` accepts initial \`taskLabels: [{ name, color }]\`; the server assigns IDs. Colors are six-digit hex strings.
- \`update_project\` changes the name, description or label catalog. A description replaces the whole text. Use \`changes.taskLabelChanges\` with \`add: [{ name, color }]\`, \`update: [{ id, name?, color? }]\` or \`remove: [id]\`. Renaming preserves selections; removing clears the label from all tasks. Names must be unique within the project.

## Deleting, archiving and sharing

These follow the substrate-records skill: only when your owner asks, and deletions wait for their approval.

- \`delete_records\` with \`recordType: "task"\` deletes the tasks in \`recordIds\` and all their subtasks.
- \`archive_record\` with a project ID archives the project, and with \`archived: false\` restores it. Both need owner access.
- \`archive_record\` with a task ID archives only that task; its subtasks and status stay as they are. It needs edit access. An archived task is read-only until it is restored with \`archived: false\`.
- \`delete_records\` with \`recordType: "project"\` needs owner access and archived projects. Archive them first.
- \`share_record\` with a project ID gives a person \`view\`, \`comment\`, \`edit\` or \`owner\` access; \`level: null\` removes it. Use actor IDs from \`get_record\` detail.members or \`list_assignees\`.

## Shared discussions

- \`get_record\` returns \`detail.discussion\`. When \`kind\` is \`thread\`, read \`threadId\` with \`read_thread\`. It is the original channel thread, not a separate task conversation. Channel access is still required; task access grants none. If \`unavailable\` is true, do not start a replacement discussion.
- Otherwise \`detail.discussionConversationId\` is the task's own conversation, or null when nobody has opened it. Read it with \`read_conversation\`; use \`read_thread\` for replies. Task view access permits reading, but posting requires comment access.
- In an interactive turn, post in it with \`reply\` using \`to.recordId\` set to the task ID. This opens the discussion when nobody has. Do not write messages through another path.
- For a fixed channel thread, use \`reply { to: { recordId: taskId }, body, requestId }\` without \`topLevel\` or \`threadId\`: the server selects the original thread. Replies reach the channel thread's audience, not just project members. For a separate task discussion, access comes from the task.
- Completing the last task whose main discussion is a thread settles that thread automatically. Settling the thread completes its linked tasks. These writes keep normal access and archive checks. Do not make a second call to sync them. Reopening either side does not change the other side, so manual overrides stay.

## Links between tasks

- \`link_records\` with two task IDs and a \`relation\` links them. The relation reads from \`recordId\` to \`otherRecordId\`: \`blocks\`, \`blocked_by\`, \`duplicates\`, \`duplicated_by\` or \`related_to\`.
- Use \`blocked_by\` when the other task must finish first. A task is blocked while a task that blocks it is open.
- A link is a cue. It never changes a status, and no status change is refused because of a link.
- \`get_record\` returns task relations in \`detail.links\`. A link whose \`task\` is null points to a task you cannot open. Do not guess what it is.
- \`unlink_records\` with the same two task IDs and relation removes a link.
- To mention a task, project or person in a discussion message, write \`@[task:<id>]\`, \`@[project:<id>]\` or \`@[person:<actor id>]\`. A mentioned person gets a notification and must be able to open the discussion.
`,
};

export const tasksGuide: AppGuide = {
  app: "tasks",
  title: "Tasks",
  purpose:
    'Work that someone must do, usually with an owner and a date, grouped in projects. "Remind me", "do not let this slip", "put it on my list", "follow up with them" and "who is doing what" are about tasks, also when your owner calls it a note, a ticket, a to-do list or something to track.',
  rules: [
    'Only humans can be assigned to tasks. Use "owner" for your owner without a lookup; do not assign tasks to yourself or another agent.',
  ],
  inputs: [
    "list_tasks { projectId?, archived?, assigneeActorId?, statuses?, priorities?, dueFrom?, dueBefore?, updatedSince?, sourceRecordId? }",
    "list_assignees { projectId, query? }",
    "create_task { requestId, projectId, title, description?, assigneeActorId?, dueDate?, priority?, labelIds?, parentTaskId?, sourceMessageId?, useSourceThreadAsDiscussion?, sourceRecordId? }",
    "update_task { requestId, taskId, changes: { title?, status?, priority?, assigneeActorId?, dueDate?, description?, labelIds?, projectId?, parentTaskId? } }",
    "update_tasks { requestId, updates: [{ taskId, changes: { title?, status?, priority?, assigneeActorId?, dueDate?, description?, labelIds?, projectId?, parentTaskId? } }] }",
    "create_project { requestId, name, description?, taskLabels?: [{ name, color }] }",
    "update_project { requestId, projectId, changes: { name?, description?, taskLabelChanges?: { add?, update?, remove? } } }",
  ],
  skill: tasksSkill,
};
