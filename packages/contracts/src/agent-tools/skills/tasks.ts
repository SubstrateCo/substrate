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

- Assign people or your owner's agents when authorized. For an agent, use actorId from list_agents, not its definition ID. Assigning a peer starts bounded work in the existing collaboration chain; assigning yourself cannot restart it.
- For your owner ("mine", "on my plate", "I will take it"), set \`assigneeActorId: "owner"\`. No lookup is needed.
- For anyone else:
  1. Call \`list_assignees\` with the project ID and part of the name.
  2. One match: use its \`id\` as \`assigneeActorId\`.
  3. Several matches: do not choose one. Ask your owner which person they mean.
  4. No match: create the task unassigned, and say so in your reply.
- For a requested assignee with \`assignable: false\`, share the project first only if the owner authorized sharing. Otherwise ask; do not silently leave the task unassigned.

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

- Use \`create_tasks { requestId, records: [{ projectId, title, ... }] }\` for one task or several. Each batch takes 1 to 100 records and succeeds completely or changes nothing. Results are \`records: [{ recordId, detail }]\` in input order; \`detail\` contains the full task.
- For task and project creates or updates, set \`returning: "ids"\` when you only need confirmation or IDs for later calls. It skips detail reads and returns \`{ records: [], recordIds: [...] }\` in input order. Omit returning (or use \`"detail"\`) when you need full final details. Do not read every record afterwards just to verify a successful compact receipt.
- Write a short title that starts with a verb, for example "Write launch checklist".
- Put context, links and acceptance criteria in the description. It accepts Markdown.
- If the task comes from a message, set \`sourceMessageId\`, as the substrate-records skill says.
- For a bug report or work already discussed in a channel, also set \`useSourceThreadAsDiscussion: true\`. The task's main discussion is then that channel thread; a source reply selects its root. Choose this on create only: it cannot be changed or removed later. Do not use it for a private chat or a record discussion. Without this flag, the source stays context and the task has its own discussion.
- The source message's files, such as a screenshot in a bug report, then show on the task in \`sourceAttachments\` for readers who can open the message. Check them with \`read_file\` to describe the problem; do not ask for the file again.
- \`attach_files\` with the task ID shares a message's file with everyone who can open the task. Use it only when your owner asks to attach the file to the task, in either work mode.
- Customer follow-up: use \`sourceRecordId\` (contact or company), never just text or \`sourceMessageId\`.
- Set \`parentTaskId\` and use its project. Create siblings in one batch; entries run sequentially and the result contains final task details.
- Only for requested custom fields, read the project with \`get_records { recordId: projectId, includeMetadata: true }\`. \`metadata.project\` gives this project's \`taskLabels\` and \`taskExtensions\` (scalar definitions and \`schemaVersion\`); \`metadata.objects\` includes the shared task definition. For each create entry's \`extensions\`, use that schemaVersion as \`expectedSchemaVersion\`, \`expectedVersion: 0\`, and \`set\` keyed by extension field IDs. Select values use option IDs, not names. Never send actor or record extension fields. Ordinary tasks need no metadata read.
- Search once for duplicates with \`type: "task"\` and a distinctive word. Match the actual deliverable: a draft and a revised copy are separate work. Report exact matches without editing them. Skip the search for a new project or subtasks of a task you read.

## Updating tasks

- \`update_tasks { requestId, updates: [{ recordId, changes }] }\` changes only supplied fields for one task or several. Select explicit IDs with search or list_tasks first, including all pages needed. For example, give each selected task \`changes: { dueDate: "2026-12-11", assigneeActorId: "owner" }\`.
- For the same patch on every selected task, use \`update_tasks { requestId, recordIds: [...], changes: { ... }, returning: "ids" }\` instead of repeating the patch. Do not combine recordIds/changes with updates. Use explicit IDs, not an inferred filter.
- A batch takes 1 to 100 distinct task IDs and succeeds completely or changes nothing. Patches run in input order; the result's \`records: [{ recordId, detail }]\` contains final details in that order. Check the result. Reuse requestId only for identical input; after correcting a failed batch, use a new requestId. More than 100 tasks need separate batches, which are not atomic together.
- Null removes the assignee or the due date.
- For requested custom-field changes, read the task with \`includeMetadata: true\`. Use \`metadata.extensions.schemaVersion\` and \`version\` as \`changes.extensions.expectedSchemaVersion\` and \`expectedVersion\`, with \`set\` for supplied scalar fields and \`clear\` for removed field IDs. The same optional patch goes in each \`update_tasks\` entry's \`changes.extensions\`. On a version conflict, reload and compare before retrying; do not guess revisions.
- For variants, read project/task \`metadata.variants\`; send its revision and selection version (0 on create) in \`variant\` or \`changes.variant\`, and choose state IDs only from \`availableStateIds\`.
- \`labelIds\` replaces a task's selected labels; \`[]\` clears them. Read the project's \`taskLabels\` for valid IDs. Changing project clears labels on the task and all subtasks; supplied \`labelIds\` apply to the root in the destination.
- To move a task, set \`changes.projectId\`, \`changes.parentTaskId\` or both in its update entry. Its subtasks move with it. A task moved to another project without a parent becomes a top-level task there; \`parentTaskId: null\` makes a subtask top level.
- To add information, use the task's shared discussion. Change the description only to correct it, because an update replaces the whole description.

## Projects

- \`get_records { recordId }\` returns a project's \`yourLevel\`, \`members\` and \`archived\` in \`detail\`. The write tools check access themselves and say what is missing, so do not read a project only to check access before a change.
- An archived project and its tasks are read-only. \`list_projects\` leaves archived projects out unless you set \`archived\`.
- \`create_projects { requestId, records: [{ name, description?, taskLabels? }] }\` creates projects as yourself. Look for existing ones with \`search\` and \`type: "project"\` first.
- Each create entry accepts initial \`taskLabels: [{ name, color }]\`; the server assigns IDs. Colors are six-digit hex strings.
- \`update_projects { requestId, updates: [{ recordId, changes }] }\` changes names, descriptions or label catalogs. A description replaces the whole text. Use \`changes.taskLabelChanges\` with \`add: [{ name, color }]\`, \`update: [{ id, name?, color? }]\` or \`remove: [id]\`. Renaming preserves selections; removing clears the label from all tasks. Names must be unique within each project.
- Project batches take 1 to 100 entries, use each update recordId once, and succeed completely or change nothing. Results are \`records: [{ recordId, detail }]\` in input order. Reuse requestId only to retry identical input.

## Shared task configuration

- Read \`read_object_configuration { objectKey: "task", scopeId: projectId }\` to create or change task variants, workflows, custom fields and layouts for that project.
- Publish \`publish_object_configuration { requestId, objectKey: "task", scopeId: projectId, configuration: { expectedRevision, catalog, fields, layouts, layoutByVariant, positions } }\`. Use the native configuration returned by the read; preserve all unchanged entries and IDs. Use its revision as expectedRevision, not catalogRevision or extensionSchemaVersion.
- Existing project configuration permissions still apply. Safe changes publish directly; destructive changes wait for server-managed owner approval. A workflow defines allowed states and transitions, not permission to change individual tasks.
- Provisioning task fields also requires workspace admin permission through your owner's access. Owning the project alone is not enough. Approval of a destructive change does not grant admin permission.

## Deleting, archiving and sharing

These follow the substrate-records skill: only when your owner asks, and deletions wait for their approval.

- \`delete_records\` with \`recordType: "task"\` deletes the tasks in \`recordIds\` and all their subtasks.
- \`archive_records { requestId, recordIds: [projectId], archived: true }\` archives the project; \`archived: false\` restores it. Both need owner access.
- \`archive_records\` with task IDs in \`recordIds\` archives only those tasks; their subtasks and status stay as they are. It needs edit access. An archived task is read-only until it is restored with \`archived: false\`.
- \`delete_records\` with \`recordType: "project"\` needs owner access and archived projects. Archive them first.
- \`share_records\` with a project ID gives a person \`view\`, \`comment\`, \`edit\` or \`owner\` access; \`level: null\` removes it. Use actor IDs from \`get_records\` detail.members or \`list_assignees\`.

## Shared discussions

- \`get_records\` returns \`detail.discussion\`. When \`kind\` is \`thread\`, read \`threadId\` with \`read_thread\`. It is the original channel thread, not a separate task conversation. Channel access is still required; task access grants none. If \`unavailable\` is true, do not start a replacement discussion.
- Otherwise \`detail.discussionConversationId\` is the task's own conversation, or null when nobody has opened it. Read it with \`read_conversation\`; use \`read_thread\` for replies. Task view access permits reading, but posting requires comment access.
- Interactive posts use \`reply\`. For a new note in the task's own discussion use \`{ to: { recordId: taskId }, topLevel: true, body, requestId }\`. To answer an existing message use \`to.threadId\` instead of \`topLevel\`.
- For a fixed channel discussion use \`to.recordId\` alone, without \`topLevel\` or \`threadId\`. The original channel thread and its audience apply.
- Completing the last task whose main discussion is a thread settles that thread automatically. Settling the thread completes its linked tasks. These writes keep normal access and archive checks. Do not make a second call to sync them. Reopening either side does not change the other side, so manual overrides stay.

## Links between tasks

- Use \`update_record_links\` with \`updates: [{ recordId, otherRecordId, relation, linked: true }]\`. The relation reads from \`recordId\` to \`otherRecordId\`: \`blocks\`, \`blocked_by\`, \`duplicates\`, \`duplicated_by\` or \`related_to\`.
- Use \`blocked_by\` when the other task must finish first. A task is blocked while a task that blocks it is open.
- A link is a cue. It never changes a status, and no status change is refused because of a link.
- \`get_records\` returns task relations in \`detail.links\`. A link whose \`task\` is null points to a task you cannot open. Do not guess what it is.
- Set \`linked: false\` with the same two task IDs and relation to remove a link.
- To mention a task, project or person in a discussion message, write \`@[task:<id>]\`, \`@[project:<id>]\` or \`@[person:<actor id>]\`. A mentioned person gets a notification and must be able to open the discussion.
`,
};

export const tasksGuide: AppGuide = {
  app: "tasks",
  title: "Tasks",
  purpose:
    'Work in projects: reminders, tickets, follow-ups, "put it on my list", "who is doing what". A note to do something is a task.',
  rules: [
    'Assign people or your owner\'s agents when authorized. Use actorId from list_agents. Use "owner" directly. Find tasks by title. Verification alone never authorizes edits; report discrepancies.',
    "One to-do: use the closest existing project. Different deliverable or revision means a new task, even for the same customer.",
    'For task/project writes use returning: "ids" unless you need detail.',
    "For requested checks on a single fix, create a record watch with stopOnCompletion: true unless reopening matters. Use the requested accessible destination.",
    "Channel mentions: use typed task/project search, list_projects and project-scoped list_assignees. Only shared results are available. Use an explicit task reference directly for a discussion note, citing the source thread.",
  ],
  inputs: [
    "list_tasks { projectId?, archived?, assigneeActorId?, statuses?, priorities?, dueFrom?, dueBefore?, updatedSince?, sourceRecordId? }",
    "list_assignees { projectId, query? }",
    "get_records { recordId, includeMetadata: true } for custom fields",
    "create_tasks { requestId, records: [{ projectId, title, assigneeActorId?, dueDate?, priority?, sourceMessageId?, useSourceThreadAsDiscussion?, sourceRecordId? }] }",
    "create_projects { requestId, records: [{ name, description?, taskLabels? }] }",
    "update_tasks and update_projects { requestId, updates: [{ recordId, changes }] } or { requestId, recordIds, changes } for one shared patch.",
    'read_object_configuration { objectKey: "task", scopeId: projectId }',
  ],
  skill: tasksSkill,
};
