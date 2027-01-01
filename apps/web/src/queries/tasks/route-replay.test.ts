import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { coveredReady, testChange, testRealtimeCache } from "../realtime/test-support";
import { projectQueryOptions, projectsQueryOptions } from "./options";
import { loadTasksRoute } from "./route";
import * as tasks from "@/api/tasks/requests";
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

const project = (name: string): Awaited<ReturnType<typeof tasks.listProjects>>[number] => ({
  entityId: "project",
  organizationId: "org",
  entityType: "project",
  audience: "private",
  name,
  description: "",
  image: null,
  archivedAt: null,
  archivedByActorEntityId: null,
  level: "edit",
});
const detail = (name: string): Awaited<ReturnType<typeof tasks.getProject>> => ({
  project: project(name),
  level: "edit",
  currentActorEntityId: "actor",
  members: [],
  actors: [],
  tasks: [],
  archivedParents: [],
  archivedCount: 0,
  links: [],
});

afterEach(() => mock.restore());

describe("Tasks loader replay", () => {
  for (const newer of [false, true])
    test(`project directory and detail ${newer ? "refresh for a newer hint" : "covering a setup hint are not read again"}`, async () => {
      const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
      const list = spyOn(tasks, "listProjects").mockResolvedValue([project("Loaded")]);
      const read = spyOn(tasks, "getProject").mockResolvedValue(detail("Loaded"));
      let hintAt = Math.floor(performance.now()) - 1;
      await loadTasksRoute({ queryClient: client, organizationId: "org" }, undefined, "project");
      if (newer) {
        hintAt = Math.ceil(performance.now()) + 1;
        list.mockResolvedValue([project("Updated")]);
        read.mockResolvedValue(detail("Updated"));
      }
      const stops = [
        new QueryObserver(client, projectsQueryOptions("org")).subscribe(() => {}),
        new QueryObserver(client, projectQueryOptions("org", "project")).subscribe(() => {}),
      ];
      const readyAt = Math.max(Math.ceil(performance.now()), hintAt) + 1;
      const cache = testRealtimeCache(client, { now: () => readyAt });
      try {
        await cache.receive(
          coveredReady({
            changes: [
              {
                ...testChange({ domain: "tasks", projectId: "project" }),
                ageMs: readyAt - hintAt,
              },
            ],
          }),
        );
        const name = newer ? "Updated" : "Loaded";
        expect(client.getQueryData(projectsQueryOptions("org").queryKey)).toEqual([project(name)]);
        expect(client.getQueryData(projectQueryOptions("org", "project").queryKey)).toEqual(
          detail(name),
        );
        const reads = newer ? 2 : 1;
        expect({ directory: list.mock.calls.length, detail: read.mock.calls.length }).toEqual({
          directory: reads,
          detail: reads,
        });
      } finally {
        for (const stop of stops) stop();
        cache.dispose();
        client.clear();
      }
    });
});
