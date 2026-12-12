import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { refreshWorkspaceCache } from "./workspace-cache";
import { queryKeys } from "@/queries/keys";
import { expect, test } from "bun:test";

test("message repair replaces mounted data, evicts history and leaves other workspaces and projects warm", async () => {
  const client = new QueryClient();
  const key = queryKeys.messages("org", "open");
  const inactive = queryKeys.messages("org", "old");
  const project = queryKeys.project("org", "project");
  const other = queryKeys.messages("other", "open");
  for (const queryKey of [key, inactive, project, other]) client.setQueryData(queryKey, "cached");
  const stop = new QueryObserver(client, {
    queryKey: key,
    staleTime: Infinity,
    queryFn: async () => "fresh",
  }).subscribe(() => {});
  try {
    await refreshWorkspaceCache(client, "org", "messaging");
    expect(client.getQueryData(key)).toBe("fresh");
    expect(client.getQueryState(inactive)).toBeUndefined();
    for (const queryKey of [project, other]) {
      expect(client.getQueryData(queryKey)).toBe("cached");
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false);
    }
  } finally {
    stop();
    client.clear();
  }
});

test("failed project repair surfaces the failure without replacing a visible project with an empty state", async () => {
  const client = new QueryClient();
  const queryKey = queryKeys.project("org", "active");
  client.setQueryData(queryKey, "old");
  const stop = new QueryObserver(client, {
    queryKey,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      throw new Error("Disconnected");
    },
  }).subscribe(() => {});
  try {
    const error = await refreshWorkspaceCache(client, "org", "projects").catch(
      (cause: Error) => cause,
    );
    expect(error).toEqual(new Error("Disconnected"));
    expect(client.getQueryData(queryKey)).toBe("old");
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
  } finally {
    stop();
    client.clear();
  }
});
