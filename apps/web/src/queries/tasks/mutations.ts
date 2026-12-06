import type { TasksWrite } from "@substrate/contracts/tasks/input";

import {
  mutationOptions,
  partialMatchKey,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { followUpsCache } from "../crm/options";
import { queryKeys } from "../keys";
import { conversationListCache } from "../messaging/options";
import { domainTargets, invalidateTargets, type QueryTarget } from "../targets";
import { mutateTasks, type getProject } from "@/api/tasks/requests";

export function useTasksMutation(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: TasksWrite) => mutateTasks({ data: { ...data, organizationId } }),
    onSuccess: (result, input) =>
      invalidateTasksWrite(client, { ...input, organizationId }, result.id),
  });
}

type ProjectData = Awaited<ReturnType<typeof getProject>>;
type TaskUpdate = Extract<TasksWrite, { action: "updateTask" }>;

function patchProjectTask(detail: ProjectData, input: TaskUpdate): ProjectData {
  const { title, description, status, priority, assigneeActorEntityId, dueDate } = input;
  const fields = Object.fromEntries(
    Object.entries({ title, description, status, priority, assigneeActorEntityId, dueDate }).filter(
      ([, value]) => value !== undefined,
    ),
  );
  return {
    ...detail,
    tasks: detail.tasks.map((task) =>
      task.entityId === input.taskEntityId ? { ...task, ...fields } : task,
    ),
  };
}

export function taskUpdateOptions(
  client: QueryClient,
  organizationId: string,
  projectEntityId: string,
) {
  const key = queryKeys.project(organizationId, projectEntityId);
  return mutationOptions({
    meta: { optimistic: [key] },
    mutationFn: (input: Omit<TaskUpdate, "action" | "organizationId" | "projectEntityId">) =>
      mutateTasks({
        data: { ...input, action: "updateTask", organizationId, projectEntityId },
      }),
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<ProjectData>(key);
      if (previous)
        client.setQueryData<ProjectData>(
          key,
          patchProjectTask(previous, {
            ...input,
            action: "updateTask",
            organizationId,
            projectEntityId,
          }),
        );
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(key, context.previous);
    },
    onSettled: (_result, _error, input) =>
      invalidateTasksWrite(
        client,
        { ...input, action: "updateTask", organizationId, projectEntityId },
        input.taskEntityId,
      ),
  });
}

export function useTaskUpdate(organizationId: string, projectEntityId: string) {
  return useMutation(taskUpdateOptions(useQueryClient(), organizationId, projectEntityId));
}

export function invalidateTasksWrite(client: QueryClient, input: TasksWrite, id: string) {
  const organizationId = input.organizationId;
  if (input.action === "archiveTask" || input.action === "restoreTask") {
    const archived = input.action === "archiveTask";
    // Move the row between the list and the Archived tab now; the refetch below confirms it.
    client.setQueryData<ProjectData>(
      queryKeys.project(organizationId, input.projectEntityId),
      (detail) =>
        detail && {
          ...detail,
          tasks: detail.tasks.map((task) =>
            task.entityId === input.taskEntityId
              ? {
                  ...task,
                  archivedAt: archived ? new Date().toISOString() : null,
                  archivedByActorEntityId: archived ? detail.currentActorEntityId : null,
                }
              : task,
          ),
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
function unchangedByWrite(action: TasksWrite["action"], organizationId: string): QueryKey[] {
  // Follow-ups list open tasks created from a CRM record, which `followUpTargets` narrows.
  const followUps = [...queryKeys.crm(organizationId), "follow-ups"];
  // A task's location is its project ID; only a move or a deletion changes it.
  const locations = [...queryKeys.tasks(organizationId), "location"];
  // Attachments change only through their own mutations or a deletion.
  const attachments = queryKeys.recordAttachments(organizationId);
  // Project edits and archiving record no activity; related feeds list messages.
  const activity = queryKeys.activity(organizationId);
  const related = queryKeys.related(organizationId);
  // Notifications show a record's title, type and project to its readers.
  const notifications = queryKeys.notifications(organizationId);
  // Labels and discussion lists show a record's title, status, project and archived state.
  const labels = queryKeys.messagePages(organizationId);
  const discussions = queryKeys.conversations(organizationId);
  // Record labels show a record's title, type and location, not its archived state.
  const recordNames = queryKeys.recordLabels(organizationId);
  const unmoved = [followUps, locations, attachments];
  switch (action) {
    case "createProject":
      return [...unmoved, notifications, labels, discussions];
    case "updateProject":
      return [...unmoved, activity, related, discussions];
    case "setProjectPicture":
      return [...unmoved, activity, related, labels, discussions, recordNames];
    case "archiveProject":
    case "restoreProject":
      return [...unmoved, activity, notifications, recordNames];
    case "addTaskLink":
    case "removeTaskLink":
      return [...unmoved, notifications, labels, discussions];
    case "archiveTask":
    case "restoreTask":
      return [...unmoved, recordNames];
    case "createTask":
    case "updateTask":
    case "share":
    case "revoke":
      return unmoved;
    case "deleteProject":
    case "deleteTask":
    case "moveTask":
      return [followUps];
  }
}

type FollowUpTask = NonNullable<ReturnType<typeof followUpsCache.read>>["tasks"][number];

/** Follow-up lists that show a matching task, or have not loaded. */
function followUpTargets(
  client: QueryClient,
  organizationId: string,
  matches: (task: FollowUpTask) => boolean,
): QueryTarget[] {
  return client
    .getQueryCache()
    .findAll({ queryKey: [...queryKeys.crm(organizationId), "follow-ups"] })
    .filter((query) => {
      const followUps = followUpsCache.read(query);
      return !followUps || followUps.tasks.some(matches);
    })
    .map(({ queryKey }) => ({ queryKey, exact: true }));
}

/** The targets a realtime viewer refreshes for the same change, narrowed to what the write changes. */
function tasksWriteTargets(client: QueryClient, input: TasksWrite, id: string): QueryTarget[] {
  const organizationId = input.organizationId;
  const unchanged = unchangedByWrite(input.action, organizationId);
  const work = (projectId: string, taskIds?: string[]) =>
    domainTargets("tasks", organizationId, undefined, undefined, { projectId, taskIds }).filter(
      ({ queryKey }) => !unchanged.some((prefix) => partialMatchKey(queryKey, prefix)),
    );
  const followUpsIn = (projectId: string) =>
    followUpTargets(client, organizationId, (task) => task.projectEntityId === projectId);
  switch (input.action) {
    case "deleteProject":
      return [
        ...work(input.projectEntityId),
        ...followUpsIn(input.projectEntityId),
        ...removedWorkResets(client, organizationId, false),
      ];
    case "moveTask":
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        ...work(input.destinationProjectEntityId, [input.taskEntityId]),
        ...followUpsIn(input.projectEntityId),
        ...removedWorkResets(client, organizationId, false),
      ];
    case "deleteTask":
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        // The deleted subtree stays in the task's project.
        ...followUpsIn(input.projectEntityId),
        ...removedWorkResets(client, organizationId, true),
      ];
    case "archiveProject":
    case "restoreProject":
      // Archiving changes which lists show the project's tasks, discussions and backlinks.
      return [
        ...work(input.projectEntityId),
        { queryKey: queryKeys.tasks(organizationId) },
        { queryKey: queryKeys.conversations(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
      ];
    case "addTaskLink":
    case "removeTaskLink":
      // The other end of a link may be in another project.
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
        // Project access decides who can read its tasks' discussions.
        { queryKey: queryKeys.messaging(organizationId), mode: "reset" },
      ];
    }
    case "createProject":
      return work(id);
    case "updateProject":
      return [
        ...work(input.projectEntityId),
        // Only the project's own discussion shows its name; task discussions show its ID.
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
      // Archiving changes which backlinks show the task.
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        { queryKey: queryKeys.related(organizationId) },
        { queryKey: queryKeys.notifications(organizationId) },
      ];
  }
}
