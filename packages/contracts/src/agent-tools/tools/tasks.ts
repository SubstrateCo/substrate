import { contextEntityTypes, discussionTarget } from "../../context/input.ts";
import { variantWrite } from "../../objects/variants.ts";
import { rowValues } from "../../tables/input.ts";
import {
  newProjectLabel,
  projectLabel,
  projectLabels,
  taskLabelChanges,
  taskLabelIds,
} from "../../tasks/labels.ts";
import { taskLinkRelations } from "../../tasks/links.ts";
import { taskPriorityValues, taskStatusValues } from "../../tasks/status.ts";
import { recordListFields } from "../../workspace.ts";
import { scalarExtensionWrite } from "./extensions.ts";
import { fileRefsOmittedByOlderServers } from "./files.ts";
import { recordLinks } from "./links.ts";
import { actor, id, level, messageRef, page, pageInput, requestId, timestamp } from "./shared.ts";
import { z } from "zod";

const projectRef = z.object({ id, name: z.string() });
const archivedFilter = recordListFields.archived.describe("active (default) | archived | all");

const status = z
  .enum(taskStatusValues)
  .describe("not_started | in_progress | in_review (waiting for review) | completed | canceled");
const priority = z.enum(taskPriorityValues).describe("none | low | medium | high | urgent");
const taskFields = {
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).describe("Markdown."),
  status,
  priority,
  labelIds: taskLabelIds.describe(
    "Project label IDs. Replaces the selection; [] clears it. Use IDs from the project's taskLabels.",
  ),
  assigneeActorId: z
    .union([id, z.literal("owner")])
    .nullable()
    .describe(
      '"owner", a person ID from list_assignees, or your owner\'s agent actorId from list_agents. Null removes the assignee.',
    ),
  dueDate: z.iso.date().nullable().describe("YYYY-MM-DD. Null removes the due date."),
};
const taskChanges = z
  .object({
    ...taskFields,
    extensions: scalarExtensionWrite,
    variant: variantWrite.describe(
      "Variant or lifecycle selection. Use metadata.variants from get_record(includeMetadata:true); send its current revision and selection version (0 before selection).",
    ),
    projectId: id.describe("Move the task to this project."),
    parentTaskId: id
      .nullable()
      .describe(
        "Move the task under this parent task. Null makes it top level. Leave both projectId and parentTaskId out to keep its place.",
      ),
  })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Supply at least one change");
// Older servers leave it out; they had no archived tasks.
const taskArchived = z
  .boolean()
  .default(false)
  .describe("An archived task is read-only until someone with edit access restores it.");
const taskSummary = z.object({
  id,
  title: z.string(),
  labels: z.array(projectLabel),
  status: z.enum(taskStatusValues),
  priority: z.enum(taskPriorityValues),
  assignee: actor.nullable(),
  dueDate: z.iso.date().nullable(),
  archived: taskArchived,
  parentTaskId: id.nullable(),
  project: projectRef,
  updatedAt: timestamp,
});
const relation = z
  .enum(taskLinkRelations)
  .describe(
    "How the task relates to the other task: blocks | blocked_by | duplicates | duplicated_by | related_to",
  );
const taskLink = z.object({
  id,
  relation,
  task: z
    .object({
      id,
      title: z.string(),
      status: z.enum(taskStatusValues),
      project: projectRef,
    })
    .nullable()
    .describe("The other task. Null when you cannot open it."),
  blocking: z.boolean().describe("True for a blocks link whose blocking task is still open."),
});
/** Full task detail, also returned by task writes. */
export const taskResult = z.object({
  id,
  title: z.string(),
  description: z.string(),
  labels: z.array(projectLabel),
  status: z.enum(taskStatusValues),
  priority: z.enum(taskPriorityValues),
  assignee: actor.nullable(),
  dueDate: z.iso.date().nullable(),
  project: projectRef,
  parent: z.object({ id, title: z.string() }).nullable(),
  subtaskCount: z.number().int(),
  source: messageRef.nullable().describe("The message this task was created from."),
  attachments: fileRefsOmittedByOlderServers.describe(
    "Files attached to the task. Task readers can open them.",
  ),
  sourceAttachments: fileRefsOmittedByOlderServers.describe(
    "Files of the source message. Only readers who can open that message see and open them.",
  ),
  discussionConversationId: id
    .nullable()
    .describe("The shared task discussion, if it has been opened."),
  discussion: discussionTarget
    .optional()
    .describe(
      "The main discussion. A thread is fixed at creation and keeps channel access rules. Unavailable discussions hide their IDs and never fall back to another conversation.",
    ),
  links: z.array(taskLink).describe("Links to other tasks."),
  linked: recordLinks.describe(
    "Linked messages and non-task records you can read. Links to other tasks are in links.",
  ),
  createdAt: timestamp,
  updatedAt: timestamp,
});
const taskWriteResult = taskResult.extend({
  extensions: z
    .object({
      schemaVersion: z.number().int().nonnegative(),
      version: z.number().int().nonnegative(),
      values: rowValues,
    })
    .optional()
    .describe(
      "Current scalar extension values and versions. Present only when extensions was supplied.",
    ),
});
const taskCounts = z
  .record(z.enum(taskStatusValues), z.number().int())
  .describe("Task counts by status, without archived tasks.");
const archived = z
  .boolean()
  .describe("An archived project and its tasks are read-only until an owner restores it.");
const projectName = z.string().trim().min(1).max(200);
const projectDescription = z.string().max(20000).describe("Markdown.");
export const projectResult = z.object({
  id,
  name: z.string(),
  description: z.string(),
  taskLabels: projectLabels,
  archived,
  yourLevel: level.describe(
    "Your access: view | comment | edit | owner. Changes need edit; archive, delete and sharing need owner.",
  ),
  members: z
    .array(z.object({ actor, level }))
    .describe(
      "People with project access. Organization owners and admins need a grant too. Agents use their owner's access.",
    ),
  taskCounts,
  linked: recordLinks,
});

export const taskTools = {
  list_projects: {
    title: "List projects",
    description:
      "List projects you can access, sorted by name. Archived projects are left out unless you set archived. Use list_tasks to see a project's tasks.",
    readOnly: true,
    input: z
      .object({
        archived: archivedFilter,
        ...pageInput,
      })
      .strict(),
    output: page(z.object({ id, name: z.string(), archived })),
  },
  create_project: {
    creates: { field: "id", type: "project" },
    title: "Create project",
    description:
      "Create a project as yourself; your owner becomes its owner. Look for an existing project first with search, type project. Returns the new project.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        name: projectName,
        description: projectDescription.optional(),
        taskLabels: z
          .array(newProjectLabel)
          .max(100)
          .optional()
          .describe("Initial task labels. IDs are generated by the server."),
      })
      .strict(),
    output: projectResult,
  },
  update_project: {
    targets: [{ field: "projectId", access: "edit", type: "project" }],
    title: "Update project",
    description:
      "Change a project's name, description or task labels. Only supplied fields change. A description replaces the whole text. taskLabelChanges adds, edits or removes labels without replacing the catalog; removing a label clears it from all tasks. Returns the updated project.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        projectId: id,
        changes: z
          .object({ name: projectName, description: projectDescription, taskLabelChanges })
          .partial()
          .strict()
          .refine((value) => Object.keys(value).length > 0, "Supply at least one change"),
      })
      .strict(),
    output: projectResult,
  },
  list_tasks: {
    title: "List tasks",
    description:
      "Filter tasks across active projects, newest update first. For a named task use search with type task instead. Filters combine with AND. Overdue: dueBefore today, statuses not_started, in_progress, in_review. Due this week: dueFrom and dueBefore. Finished since: updatedSince and statuses completed.",
    readOnly: true,
    input: z
      .object({
        projectId: id
          .optional()
          .describe("Omit to list tasks from every active project you can open."),
        archived: archivedFilter,
        statuses: z.array(z.enum(taskStatusValues)).min(1).max(5).optional(),
        priorities: z
          .array(z.enum(taskPriorityValues))
          .min(1)
          .max(5)
          .optional()
          .describe("Only tasks with one of these priorities, such as high and urgent."),
        assigneeActorId: z
          .union([id, z.literal("owner"), z.literal("me")])
          .optional()
          .describe('"owner" for tasks of your owner, "me" for your own, or an actor ID.'),
        dueBefore: z.iso
          .date()
          .optional()
          .describe("Only tasks with a due date before this day (YYYY-MM-DD)."),
        dueFrom: z.iso
          .date()
          .optional()
          .describe("Only tasks with a due date on or after this day (YYYY-MM-DD)."),
        updatedSince: timestamp
          .optional()
          .describe(
            "Only tasks changed at or after this time (ISO 8601 with offset). A status change is a change.",
          ),
        parentTaskId: id
          .nullable()
          .optional()
          .describe("A task ID returns its subtasks. Null returns top-level tasks. Omit for all."),
        sourceRecordId: id
          .optional()
          .describe(
            "Only follow-up tasks created from this record with create_task sourceRecordId.",
          ),
        ...pageInput,
      })
      .strict(),
    output: page(taskSummary),
  },
  create_task: {
    targets: [
      // The task can move later; a replay checks the task itself.
      { field: "projectId", access: "edit", type: "project", replay: false },
      { field: "parentTaskId", access: "edit", type: "task", replay: false },
      { field: "sourceMessageId", access: "message" },
      // The follow-up handler accepts only customer records and names them when it refuses one.
      { field: "sourceRecordId", access: "edit", type: contextEntityTypes, replay: false },
    ],
    creates: { field: "id", type: "task" },
    // A replay names the project the task was created in; the agent must still be able to open it.
    shows: [{ field: "project.id", type: "project" }],
    title: "Create task",
    description:
      "Create and return a task. Link the exact sourceMessageId, even for a reply. For channel reports or existing channel discussions also set useSourceThreadAsDiscussion true (permanent; never for DMs). Customer follow-up: use sourceRecordId instead. Wait for pending changes to that record before creating the task. Defaults: not_started, priority none. dueDate sets no reminder.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        projectId: id,
        ...z.object(taskFields).partial().shape,
        title: taskFields.title,
        extensions: scalarExtensionWrite.optional(),
        variant: variantWrite
          .optional()
          .describe(
            "Variant and initial lifecycle state from the project's metadata.variants. Use expectedVersion 0.",
          ),
        parentTaskId: id.optional().describe("Create the task as a subtask of this task."),
        sourceMessageId: id
          .optional()
          .describe(
            "Message describing the work, not its thread root or the owner's pointer. Omit for a standalone DM request.",
          ),
        useSourceThreadAsDiscussion: z
          .boolean()
          .optional()
          .describe(
            "True uses sourceMessageId's channel thread as the permanent main discussion. A reply selects its root. Requires sourceMessageId. Omit or false keeps a separate task discussion.",
          ),
        sourceRecordId: id
          .optional()
          .describe(
            "The contact, company, deal or interaction this task follows up on. Needs edit access to it. Not with sourceMessageId or parentTaskId.",
          ),
      })
      .strict(),
    output: taskWriteResult,
  },
  update_task: {
    targets: [
      { field: "taskId", access: "edit", type: "task" },
      // The task can move again; a replay checks the task itself.
      { field: "changes.projectId", access: "edit", type: "project", replay: false },
      { field: "changes.parentTaskId", access: "edit", type: "task", replay: false },
    ],
    title: "Update or move task",
    description:
      "Change one task; use update_tasks for several tasks. Change only the fields you supply. Null clears the assignee or due date. labelIds replaces the selection; [] clears it. Completing the last task with the same main discussion thread settles that thread automatically; reopening a task does not reopen the thread. To move the task with all its subtasks, set projectId, parentTaskId or both: parentTaskId null makes it a top-level task, and a parent must be in the destination project. Moving needs edit access on both projects, and every assignee must be able to open the destination. Changing project clears labels on the whole subtree; supplied labelIds apply to the root in the destination. Returns the updated task.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        taskId: id,
        changes: taskChanges,
      })
      .strict(),
    output: taskWriteResult,
  },
  update_tasks: {
    targets: [
      { field: "updates[].taskId", access: "edit", type: "task" },
      { field: "updates[].changes.projectId", access: "edit", type: "project", replay: false },
      { field: "updates[].changes.parentTaskId", access: "edit", type: "task", replay: false },
    ],
    shows: [{ field: "tasks[].project.id", type: "project" }],
    title: "Update or move tasks",
    description:
      "Atomically update up to 100 explicit task IDs, each with its own changes. Find the IDs with search or list_tasks first. Uses the same patch, assignment and subtree-move rules as update_task. Only supplied fields change; null clears an assignee or due date, and labelIds replaces the selection. Applies patches in input order and returns final task details in that order. Any failure rolls back the whole batch. Supply each task ID once. Reuse requestId only to retry identical input; use a new one for corrected input.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z.strictObject({
      requestId,
      updates: z
        .array(z.strictObject({ taskId: id, changes: taskChanges }))
        .min(1)
        .max(100)
        .refine(
          (updates) => new Set(updates.map((update) => update.taskId)).size === updates.length,
          "Supply each task ID only once.",
        ),
    }),
    output: z.object({ tasks: z.array(taskWriteResult) }),
  },
} as const;
