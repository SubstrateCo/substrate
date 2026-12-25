import { ApiError, NetworkError, readResult } from "@substrate/contracts/http-result";
import {
  projectTaskConfiguration,
  type ProjectTaskConfiguration,
  type PublishProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { api } from "../client";

export function getTaskConfiguration(
  organizationId: string,
  projectEntityId: string,
  signal?: AbortSignal,
): Promise<ProjectTaskConfiguration> {
  return readConfiguration(
    api.tasks.projects[":projectEntityId"]["task-configuration"].$get(
      { param: { projectEntityId }, query: { organizationId } },
      { init: { signal } },
    ),
  );
}

export function publishTaskConfiguration(
  organizationId: string,
  projectEntityId: string,
  value: PublishProjectTaskConfiguration,
): Promise<ProjectTaskConfiguration> {
  return readConfiguration(
    api.tasks.projects[":projectEntityId"]["task-configuration"].$put({
      param: { projectEntityId },
      query: { organizationId },
      json: value,
    }),
  );
}

async function readConfiguration(
  response: Promise<Pick<Response, "ok" | "status" | "json">>,
): Promise<ProjectTaskConfiguration> {
  let resolved;
  try {
    resolved = await response;
  } catch (error) {
    if (error instanceof TypeError) throw new NetworkError(error);
    throw error;
  }
  if (!resolved.ok) return readResult(Promise.resolve(resolved));
  let payload: unknown;
  try {
    payload = await resolved.json();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      "INTERNAL_ERROR",
      "The server returned an invalid response.",
      resolved.status,
    );
  }
  return projectTaskConfiguration.parse(payload);
}
