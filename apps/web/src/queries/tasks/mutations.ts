import type { TasksWrite } from "@substrate/contracts/tasks/input";

import {
  mutationOptions,
  partialMatchKey,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { followUpsCache } from "../contact-records/options";
import { followUpsCache as dealFollowUpsCache } from "../crm/options";
import { queryKeys } from "../keys";
import { conversationListCache } from "../messaging/options";
import { realtimeHealth } from "../realtime/health";
import { domainTargets, invalidateTargets, type QueryTarget } from "../targets";
import { beginTaskUpdate } from "./pending-updates";
import { moveArchivedTask, type ProjectData, type ProjectTask } from "./project-patch";
import { mutateTasks, type getProjectArchived, type getTask } from "@/api/tasks/requests";
import { z } from "zod";

export function useTasksMutation(organizationId: string, options?: { errorMessage?: string }) {
  const client = useQueryClient();
  return useMutation({
    meta: options?.errorMessage ? { errorMessage: options.errorMessage } : undefined,
    mutationFn: (data: TasksWrite) => mutateTasks({ data: { ...data, organizationId } }),
    onSuccess: (result, input) =>
      invalidateTasksWrite(client, { ...input, organizationId }, result.id),
  });
}

type ArchivedPage = Awaited<ReturnType<typeof getProjectArchived>>;
type TaskData = Awaited<ReturnType<typeof getTask>>;
type TaskUpdate = Extract<TasksWrite, { action: "updateTask" }>;
type TaskSummaries = Pick<ProjectData, "tasks">;

/** Patches the project's task item. Its description is in the task's own read. */
function patchProjectTask<T extends TaskSummaries>(detail: T, input: TaskUpdate): T {
  const fields = Object.fromEntries(
    itemFields.flatMap((field) =>
      input[field] === undefined ? [] : [[field, input[field]] as const],
    ),
  );
  return {
    ...detail,
    tasks: detail.tasks.map((task) =>
      task.entityId === input.taskEntityId ? { ...task, ...fields } : task,
    ),
  };
}

/**
 * Shows a committed task update from its input until its hint reads the task. Data that already
 * shows it, as after an optimistic patch, is left alone: a write would make the hint's read of the
 * task look outdated and read the whole project instead.
 */
function showTaskUpdate(client: QueryClient, input: TaskUpdate) {
  const { organizationId, projectEntityId, taskEntityId, description } = input;
  const projectKey = queryKeys.project(organizationId, projectEntityId);
  const detail = client.getQueryData<ProjectData>(projectKey);
  const item = detail?.tasks.find((task) => task.entityId === taskEntityId);
  const shown = (field: (typeof itemFields)[number]) =>
    input[field] === undefined || item?.[field] === input[field];
  if (detail && item && !itemFields.every(shown))
    client.setQueryData(projectKey, patchProjectTask(detail, input));
  for (const [key, inspector] of client.getQueriesData<TaskSummaries>({
    queryKey: queryKeys.taskInspector(organizationId, projectEntityId),
  })) {
    const listed = inspector?.tasks.find((task) => task.entityId === taskEntityId);
    if (
      inspector &&
      listed &&
      itemFields.some((field) => input[field] !== undefined && listed[field] !== input[field])
    )
      client.setQueryData(key, patchProjectTask(inspector, input));
  }
  const taskKey = queryKeys.task(organizationId, taskEntityId);
  const task = client.getQueryData<TaskData>(taskKey);
  if (description !== undefined && task && task.description !== description)
    client.setQueryData<TaskData>(taskKey, { ...task, description });
}

/** The fields of a project's task item that an update can set. */
const itemFields = [
  "title",
  "status",
  "priority",
  "assigneeActorEntityId",
  "dueDate",
  "labelIds",
] as const;

const descriptionEdit = z.object({ taskEntityId: z.string(), description: z.string() });

export function taskUpdateOptions(
  client: QueryClient,
  organizationId: string,
  projectEntityId: string,
  errorMessage?: string,
) {
  const key = queryKeys.project(organizationId, projectEntityId);
  const inspectors = queryKeys.taskInspector(organizationId, projectEntityId);
  return mutationOptions({
    meta: {
      ...(errorMessage ? { errorMessage } : undefined),
      optimisticFor: ({ state }) => {
        const keys: QueryKey[] = [key];
        const edit = descriptionEdit.safeParse(state.variables);
        if (edit.success) keys.push(queryKeys.task(organizationId, edit.data.taskEntityId));
        for (const query of client.getQueryCache().findAll({ queryKey: inspectors }))
          keys.push(query.queryKey);
        return keys;
      },
    },
    mutationFn: (input: Omit<TaskUpdate, "action" | "organizationId" | "projectEntityId">) =>
      mutateTasks({
        data: { ...input, action: "updateTask", organizationId, projectEntityId },
      }),
    onMutate: async (input) => {
      const taskKey = queryKeys.task(organizationId, input.taskEntityId);
      const { description } = input;
      await Promise.all([
        client.cancelQueries({ queryKey: key }),
        client.cancelQueries({ queryKey: inspectors }),
        description === undefined ? undefined : client.cancelQueries({ queryKey: taskKey }),
      ]);
      const update = beginTaskUpdate(client, {
        ...input,
        action: "updateTask",
        organizationId,
        projectEntityId,
      });
      if (itemFields.some((field) => input[field] !== undefined)) {
        update.patch<ProjectData>(key, patchProjectTask);
        for (const [inspectorKey, detail] of client.getQueriesData<TaskSummaries>({
          queryKey: inspectors,
        }))
          if (detail?.tasks.some((task) => task.entityId === input.taskEntityId))
            update.patch<TaskSummaries>(inspectorKey, patchProjectTask);
      }
      if (description !== undefined)
        update.patch<TaskData>(taskKey, (task, change) =>
          change.taskEntityId === input.taskEntityId && change.description !== undefined
            ? { ...task, description: change.description }
            : task,
        );
      return update.settle;
    },
    onSettled: (_result, error, _input, settle) => {
      const edits = settle?.(!!error);
      if (!edits) return;
      // Single live writes are already visible and their hints refresh them. Overlapping
      // writes need a final server read: acknowledgement order need not match commit order.
      const serverDerived = edits.some((edit) => edit.variant || edit.extensions);
      const settledLive = !error && realtimeHealth.isLive(organizationId);
      if (edits.length === 1 && !serverDerived && settledLive) return;
      return invalidateTargets(
        client,
        edits.flatMap((edit) => tasksWriteTargets(client, edit, edit.taskEntityId)),
      );
    },
  });
}

export function useTaskUpdate(
  organizationId: string,
  projectEntityId: string,
  options?: { errorMessage?: string },
) {
  return useMutation(
    taskUpdateOptions(useQueryClient(), organizationId, projectEntityId, options?.errorMessage),
  );
}

/**
 * Refreshes what a successful write changed, for the writer. While realtime is live for the
 * workspace, a task update's own hint reaches the writer too and refreshes every view it changes,
 * the project through one read of the task; the writer then shows its input and reads nothing.
 */
export function invalidateTasksWrite(
  client: QueryClient,
  input: TasksWrite,
  id: string,
  live = realtimeHealth.isLive(input.organizationId),
) {
  const organizationId = input.organizationId;
  if (input.action === "updateTask" && live) {
    if (!input.variant && !input.extensions) {
      showTaskUpdate(client, input);
      return Promise.resolve();
    }
  }
  if (input.action === "archiveTask" || input.action === "restoreTask") {
    const archived = input.action === "archiveTask";
    const { projectEntityId, taskEntityId } = input;
    const archiveKey = queryKeys.projectArchivedTasks(organizationId, projectEntityId);
    const projectKey = queryKeys.project(organizationId, projectEntityId);
    const taskKey = queryKeys.projectTask(organizationId, projectEntityId, taskEntityId);
    const restored = archived
      ? undefined
      : (client
          .getQueryData<InfiniteData<ArchivedPage>>(archiveKey)
          ?.pages.flatMap((page) => page.items)
          .find((task) => task.entityId === taskEntityId) ??
        client.getQueryData<ProjectTask | null>(taskKey) ??
        undefined);
    const cached = client.getQueryData<ProjectData>(projectKey);
    const listed = cached?.tasks.find((task) => task.entityId === taskEntityId);
    if (archived && cached && listed) {
      const item: ProjectTask = {
        ...listed,
        archivedAt: new Date().toISOString(),
        archivedByActorEntityId: cached.currentActorEntityId,
      };
      client.setQueryData(taskKey, item);
    }
    client.setQueryData<ProjectData>(
      projectKey,
      (detail) => detail && moveArchivedTask(detail, taskEntityId, archived, restored),
    );
    if (!archived)
      client.setQueryData<InfiniteData<ArchivedPage>>(
        archiveKey,
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: page.items.filter((task) => task.entityId !== taskEntityId),
            })),
          },
      );
  }
  if (input.action === "deleteTask")
    client.setQueryData<ProjectData>(
      queryKeys.project(organizationId, input.projectEntityId),
      (detail) => {
        if (!detail) return detail;
        const removed = new Set([input.taskEntityId]);
        let size: number;
        do {
          size = removed.size;
          for (const task of detail.tasks)
            if (task.parentTaskEntityId && removed.has(task.parentTaskEntityId))
              removed.add(task.entityId);
        } while (removed.size !== size);
        return {
          ...detail,
          tasks: detail.tasks.filter((task) => !removed.has(task.entityId)),
          links: detail.links.filter(
            (link) =>
              !(link.source && removed.has(link.source.entityId)) &&
              !(link.target && removed.has(link.target.entityId)),
          ),
        };
      },
    );
  return invalidateTargets(client, tasksWriteTargets(client, input, id));
}

/**
 * Messaging data that may show a discussion of removed work. Histories and reactions of a
 * conversation that a cached list shows without a subject stay: a conversation never gains one,
 * and its messages and their files do not depend on any task.
 */
function discussionResets(client: QueryClient, organizationId: string): QueryTarget[] {
  const ordinary = new Set<unknown>();
  for (const query of client
    .getQueryCache()
    .findAll({ queryKey: queryKeys.conversations(organizationId) }))
    for (const conversation of conversationListCache.read(query) ?? [])
      if (conversation.subjectEntityId === null) ordinary.add(conversation.id);
  const messaging = queryKeys.messaging(organizationId);
  if (!ordinary.size) return [{ queryKey: messaging, mode: "reset" }];
  const histories = [
    queryKeys.conversationMessages(organizationId),
    queryKeys.conversationReactions(organizationId),
  ];
  return client
    .getQueryCache()
    .findAll({
      queryKey: messaging,
      predicate: ({ queryKey }) =>
        !histories.some(
          (prefix) => partialMatchKey(queryKey, prefix) && ordinary.has(queryKey[prefix.length]),
        ),
    })
    .map(({ queryKey }) => ({ queryKey, exact: true, mode: "reset" }));
}

/**
 * Deleted or moved work changes who can read it and its discussions, so the writer drops what
 * may show it. A deleted task's project stays visible; its cached detail already omits the task.
 */
function removedWorkResets(
  client: QueryClient,
  organizationId: string,
  keepProjects: boolean,
): QueryTarget[] {
  const reset = (queryKey: QueryKey): QueryTarget => ({ queryKey, mode: "reset" });
  return [
    ...(keepProjects
      ? [
          { queryKey: queryKeys.projects(organizationId) },
          { queryKey: queryKeys.projectDetails(organizationId) },
          reset([...queryKeys.tasks(organizationId), "location"]),
          reset([...queryKeys.tasks(organizationId), "task"]),
        ]
      : [reset(queryKeys.tasks(organizationId))]),
    ...discussionResets(client, organizationId),
    ...[
      queryKeys.recordAttachments(organizationId),
      queryKeys.recordDiscussion(organizationId),
      queryKeys.related(organizationId),
      queryKeys.activity(organizationId),
      queryKeys.messagePages(organizationId),
      queryKeys.messageTargets(organizationId),
      queryKeys.recordLabels(organizationId),
      queryKeys.notifications(organizationId),
      ...queryKeys.searches(organizationId),
    ].map(reset),
  ];
}

/**
 * Data in the shared work mapping that the writer knows its write leaves unchanged. A realtime
 * viewer does not know which write a change came from, so it keeps them.
 */
function unchangedByWrite(input: TasksWrite, organizationId: string): QueryKey[] {
  const { action } = input;
  const followUps = [
    [...queryKeys.contactRecords(organizationId), "follow-ups"],
    [...queryKeys.crm(organizationId), "follow-ups"],
  ];
  const locations = [...queryKeys.tasks(organizationId), "location"];
  const descriptions = [...queryKeys.tasks(organizationId), "task"];
  const attachments = queryKeys.recordAttachments(organizationId);
  const activity = queryKeys.activity(organizationId);
  const related = queryKeys.related(organizationId);
  const notifications = queryKeys.notifications(organizationId);
  const labels = queryKeys.messagePages(organizationId);
  const discussions = queryKeys.conversations(organizationId);
  const recordNames = queryKeys.recordLabels(organizationId);
  const unmoved = [...followUps, locations, attachments, descriptions];
  switch (action) {
    case "createProject":
    case "addTaskLink":
    case "removeTaskLink":
      return [...unmoved, notifications, labels, discussions];
    case "updateProject":
      return [...unmoved, ...(input.taskLabelChanges ? [] : [activity]), related, discussions];
    case "setProjectPicture":
      return [...unmoved, activity, related, labels, discussions, recordNames];
    case "archiveProject":
    case "restoreProject":
      return [...unmoved, activity, notifications, recordNames];
    case "updateTask":
      return input.description === undefined ? unmoved : [...followUps, locations, attachments];
    case "archiveTask":
    case "restoreTask":
      return [...unmoved, recordNames];
    case "createTask":
    case "share":
    case "revoke":
      return unmoved;
    case "deleteProject":
    case "deleteTask":
    case "moveTask":
      return followUps;
  }
}

type FollowUpTask = NonNullable<ReturnType<typeof followUpsCache.read>>["tasks"][number];

/** Follow-up lists that show a matching task, or have not loaded. */
function followUpTargets(
  client: QueryClient,
  organizationId: string,
  matches: (task: FollowUpTask) => boolean,
): QueryTarget[] {
  const cache = client.getQueryCache();
  return [
    ...cache.findAll({ queryKey: [...queryKeys.contactRecords(organizationId), "follow-ups"] }),
    ...cache.findAll({ queryKey: [...queryKeys.crm(organizationId), "follow-ups"] }),
  ]
    .filter((query) => {
      const followUps = followUpsCache.read(query) ?? dealFollowUpsCache.read(query);
      return !followUps || followUps.tasks.some(matches);
    })
    .map(({ queryKey }) => ({ queryKey, exact: true }));
}

/** The targets a realtime viewer refreshes for the same change, narrowed to what the write changes. */
function tasksWriteTargets(client: QueryClient, input: TasksWrite, id: string): QueryTarget[] {
  const organizationId = input.organizationId;
  const unchanged = unchangedByWrite(input, organizationId);
  const work = (projectId: string, taskIds?: string[]) =>
    domainTargets("tasks", organizationId, undefined, undefined, { projectId, taskIds }).filter(
      ({ queryKey }) => !unchanged.some((prefix) => partialMatchKey(queryKey, prefix)),
    );
  const followUpsIn = (projectId: string) =>
    followUpTargets(client, organizationId, (task) => task.projectEntityId === projectId);
  switch (input.action) {
    case "deleteProject":
    case "moveTask":
    case "deleteTask": {
      const taskIds = input.action === "deleteProject" ? undefined : [input.taskEntityId];
      return [
        ...work(input.projectEntityId, taskIds),
        ...(input.action === "moveTask" ? work(input.destinationProjectEntityId, taskIds) : []),
        ...followUpsIn(input.projectEntityId),
        ...removedWorkResets(client, organizationId, input.action === "deleteTask"),
      ];
    }
    case "archiveProject":
    case "restoreProject":
      return [
        ...work(input.projectEntityId),
        { queryKey: queryKeys.tasks(organizationId) },
        { queryKey: queryKeys.conversations(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
      ];
    case "addTaskLink":
    case "removeTaskLink":
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        { queryKey: queryKeys.projectDetails(organizationId) },
        { queryKey: queryKeys.activity(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
      ];
    case "share":
    case "revoke": {
      const detail = client.getQueryData<ProjectData>(
        queryKeys.project(organizationId, input.projectEntityId),
      );
      const entityIds = [
        input.projectEntityId,
        ...(detail?.tasks.map((task) => task.entityId) ?? []),
      ];
      return [
        ...work(input.projectEntityId),
        { queryKey: queryKeys.messagePages(organizationId), linksTo: entityIds },
        ...entityIds.flatMap((entityId) => [
          { queryKey: queryKeys.related(organizationId, entityId) },
          { queryKey: queryKeys.activity(organizationId, entityId) },
        ]),
        { queryKey: queryKeys.messaging(organizationId), mode: "reset" },
      ];
    }
    case "createProject":
      return work(id);
    case "updateProject":
      return [
        ...work(input.projectEntityId),
        {
          queryKey: queryKeys.conversations(organizationId),
          discussesWork: { projectId: input.projectEntityId, taskIds: [input.projectEntityId] },
        },
      ];
    case "setProjectPicture":
      return work(input.projectEntityId);
    case "createTask":
      return [
        ...work(input.projectEntityId, [id]),
        { queryKey: queryKeys.notifications(organizationId) },
      ];
    case "updateTask":
      return [
        ...work(input.projectEntityId, [id]),
        ...followUpTargets(client, organizationId, (task) => task.entityId === id),
        { queryKey: queryKeys.notifications(organizationId) },
      ];
    case "archiveTask":
    case "restoreTask":
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        { queryKey: queryKeys.related(organizationId) },
        { queryKey: queryKeys.notifications(organizationId) },
      ];
  }
}
