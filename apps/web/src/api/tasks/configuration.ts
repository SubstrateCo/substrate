import { readResult } from "@substrate/contracts/http-result";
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
  const resolved = await response;
  if (!resolved.ok) return readResult(Promise.resolve(resolved));
  return projectTaskConfiguration.parse(await resolved.json());
}
