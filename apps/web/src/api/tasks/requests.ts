import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { projectArchivedRequest, projectRequest } from "@substrate/contracts/tasks/input";
import { expandProjectLink } from "@substrate/contracts/tasks/links";

import { api, get, jsonRequest } from "../client";
import { uploadPictureBytes } from "../files/pictures";
import type { z } from "zod";

export const listProjects = get(api.tasks.projects.$get);
export const listTaskDestinations = get(api.tasks["task-destinations"].$get);
export const previewProjectRevocation = get(api.tasks["project-revocation"].$get);
export const getAssignedTasks = get(api.tasks.assigned.$get);
export async function getProject({ data, signal }: ApiInput<z.input<typeof projectRequest>>) {
  const detail = await readResult(api.tasks.project.$get({ query: data }, { init: { signal } }));
  // The response leaves out each task's project, and each link end's in this project.
  const projectEntityId = detail.project.entityId;
  return {
    ...detail,
    tasks: detail.tasks.map((task) => ({ ...task, projectEntityId })),
    links: detail.links.map((link) => expandProjectLink(link, detail.project)),
  };
}
/** The named tasks of a project, archived ones too, and the links that touch them. */
export async function getProjectTasks({
  data,
  signal,
}: ApiInput<{ organizationId: string; projectEntityId: string; taskEntityIds: string[] }>) {
  const { taskEntityIds, ...query } = data;
  const read = await readResult(
    api.tasks["project-tasks"].$get(
      { query: { ...query, taskEntityIds: taskEntityIds.join(",") } },
      { init: { signal } },
    ),
  );
  const { projectEntityId } = data;
  return { ...read, tasks: read.tasks.map((task) => ({ ...task, projectEntityId })) };
}
/** A page of the project's archived tasks, most recently archived first. */
export async function getProjectArchived({
  data,
  signal,
}: ApiInput<z.input<typeof projectArchivedRequest>>) {
  const page = await readResult(
    api.tasks["project-archived"].$get({ query: data }, { init: { signal } }),
  );
  const { projectEntityId } = data;
  return { ...page, items: page.items.map((task) => ({ ...task, projectEntityId })) };
}
export const getTask = get(api.tasks.task.$get);
export const getTaskLocation = get(api.tasks["task-location"].$get);
export async function getTaskInspector({
  data,
  signal,
}: ApiInput<{ organizationId: string; projectEntityId: string; taskEntityId: string }>) {
  const read = await readResult(
    api.tasks["task-inspector"].$get({ query: data }, { init: { signal } }),
  );
  return {
    ...read,
    tasks: read.tasks.map((task) => ({ ...task, projectEntityId: data.projectEntityId })),
    links: read.links.map((link) => expandProjectLink(link, read.project)),
  };
}
export const mutateTasks = jsonRequest(api.tasks.mutations.$post);

export const setProjectPicture = (
  organizationId: string,
  projectEntityId: string,
  image: string | null,
) => mutateTasks({ data: { action: "setProjectPicture", organizationId, projectEntityId, image } });

export async function uploadProjectPicture(
  organizationId: string,
  projectEntityId: string,
  file: File,
  signal?: AbortSignal,
  onCommit?: () => void,
) {
  const { url } = await uploadPictureBytes(
    file,
    { kind: "project-icon", organizationId, projectEntityId },
    signal,
  );
  signal?.throwIfAborted();
  onCommit?.();
  return setProjectPicture(organizationId, projectEntityId, url);
}
