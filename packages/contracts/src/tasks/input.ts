import { shareLevels } from "../access/levels.ts";
import { scalarExtensionWrite } from "../agent-tools/tools/extensions.ts";
import { attachmentFileIds } from "../files/attachments.ts";
import { projectIcon } from "../files/pictures.ts";
import { variantWrite } from "../objects/variants.ts";
import { exportFormat, recordListFields, workspaceInput } from "../workspace.ts";
import { newProjectLabel, taskLabelChanges, taskLabelIds } from "./labels.ts";
import { taskLinkRelations } from "./links.ts";
import { projectAudiences } from "./project-access.ts";
import { taskPriorityValues, taskStatusValues } from "./status.ts";
import { z } from "zod";

export const projectList = workspaceInput.extend({ archived: recordListFields.archived });
export const projectRequest = workspaceInput.extend({ projectEntityId: z.uuid() });
export const projectRevocationRequest = projectRequest.extend({ actorEntityId: z.uuid() });
const taskRequest = projectRequest.extend({ taskEntityId: z.uuid() });
/** Named tasks of a project, comma-separated: as many as one realtime hint names. */
export const projectTasksRequest = projectRequest.extend({
  taskEntityIds: z
    .string()
    .transform((value) => [...new Set(value.split(","))])
    .pipe(z.array(z.uuid()).min(1).max(50)),
});
/** A page of a project's archived tasks; the cursor is the previous page's `nextCursor`. */
export const projectArchivedRequest = projectRequest.extend({
  cursor: z.string().max(100).optional(),
});
export const taskLocationRequest = workspaceInput.extend({ taskEntityId: z.uuid() });
const title = z.string().trim().min(1).max(300);
const description = z.string().max(20000);
const projectName = z.string().trim().min(1).max(200);
export const projectFields = z.object({ name: projectName, description });
export const taskFields = z.object({
  title,
  description,
  status: z.enum(taskStatusValues),
  priority: z.enum(taskPriorityValues),
  assigneeActorEntityId: z.uuid().nullable(),
  dueDate: z.iso.date().nullable(),
  labelIds: taskLabelIds.optional(),
  variant: variantWrite.optional(),
  extensions: scalarExtensionWrite.optional(),
});
export const createTaskFields = taskFields.partial().extend({ title });

export const tasksWrite = z.discriminatedUnion("action", [
  workspaceInput.extend({
    action: z.literal("createProject"),
    audience: z.enum(projectAudiences).optional(),
    name: projectName,
    description: description.optional(),
    taskLabels: z.array(newProjectLabel).max(100).optional(),
  }),
  projectRequest
    .extend({
      action: z.literal("updateProject"),
      ...projectFields.partial().shape,
      taskLabelChanges: taskLabelChanges.optional(),
    })
    .strict()
    .refine(
      (input) =>
        input.name !== undefined ||
        input.description !== undefined ||
        input.taskLabelChanges !== undefined,
      "Change at least one project field.",
    ),
  projectRequest
    .extend({
      action: z.literal("createTask"),
      parentTaskEntityId: z.uuid().optional(),
      attachmentFileIds: attachmentFileIds.optional(),
      requestId: z.uuid().optional(),
      sourceMessageId: z.uuid().optional(),
      useSourceThreadAsDiscussion: z.boolean().optional(),
    })
    .extend(createTaskFields.shape)
    .refine(
      (input) => !input.useSourceThreadAsDiscussion || !!input.sourceMessageId,
      "Select a source channel message for the main discussion.",
    ),
  taskRequest
    .extend({ action: z.literal("updateTask") })
    .extend(taskFields.partial().shape)
    .refine(
      (input) => Object.keys(taskFields.shape).some((key) => key in input),
      "Change at least one task field.",
    ),
  taskRequest.extend({
    action: z.literal("addTaskLink"),
    relation: z.enum(taskLinkRelations),
    otherTaskEntityId: z.uuid(),
  }),
  taskRequest.extend({ action: z.literal("removeTaskLink"), linkId: z.uuid() }),
  projectRequest.extend({
    action: z.literal("share"),
    actorEntityId: z.uuid(),
    level: z.enum(shareLevels("project")),
  }),
  projectRevocationRequest
    .extend({
      action: z.literal("revoke"),
      expectedAccessVersion: z.int().nonnegative().optional(),
      expectedArchivedTasks: z.int().nonnegative().optional(),
      unassignTasks: z.literal(true).optional(),
    })
    .refine(
      (input) => !input.unassignTasks || input.expectedAccessVersion !== undefined,
      "Review assignments before removing access.",
    ),
  projectRequest.extend({ action: z.literal("setProjectPicture"), image: projectIcon }),
  projectRequest.extend({ action: z.literal("archiveProject") }),
  projectRequest.extend({ action: z.literal("restoreProject") }),
  projectRequest.extend({ action: z.literal("deleteProject") }),
  taskRequest.extend({ action: z.literal("deleteTask") }),
  taskRequest.extend({ action: z.literal("archiveTask") }),
  taskRequest.extend({ action: z.literal("restoreTask") }),
  taskRequest.extend({
    action: z.literal("moveTask"),
    destinationProjectEntityId: z.uuid(),
    parentTaskEntityId: z.uuid().nullable(),
  }),
]);

export type TasksWrite = z.input<typeof tasksWrite>;

export const projectExport = projectRequest.extend({
  format: exportFormat.optional(),
});
export type ProjectExport = z.output<typeof projectExport>;
