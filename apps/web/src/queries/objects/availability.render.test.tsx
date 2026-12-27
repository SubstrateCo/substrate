import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { privateQueries, recheckPrivate } from "../realtime/access/private-access";
import { domainTargets, invalidateTargets } from "../targets";
import { expectInvalidates } from "../test-support";
import { fieldAvailabilityOptions, useFieldAvailability } from "./availability";
import * as objects from "@/api/objects";
import { expect, spyOn, test } from "bun:test";
const { act, renderHook, waitFor } = await import("@testing-library/react");

type Scope = Parameters<typeof useFieldAvailability>[0];
const scope: Scope = {
  organizationId: "org",
  userId: "user",
  objectKey: "task",
  projectEntityId: "a",
};
const catalog = {
  objectKey: "task" as const,
  schemaVersion: 2,
  fields: [{ id: "private", operations: ["read" as const] }],
};
type Result = Awaited<ReturnType<typeof objects.loadFieldAvailability>>;
function mount(client: QueryClient) {
  return renderHook(useFieldAvailability, {
    initialProps: scope,
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

test("field availability isolates users, organizations, objects and projects", async () => {
  const client = new QueryClient();
  const key = (input: Scope) => fieldAvailabilityOptions(input).queryKey;
  client.setQueryData(key(scope), catalog);
  try {
    for (const other of [
      { ...scope, userId: "other" },
      { ...scope, organizationId: "other" },
      { ...scope, projectEntityId: "b" },
      { ...scope, projectEntityId: undefined },
    ])
      expect(client.getQueryData(key(other))).toBeUndefined();
    const workspace = { ...scope, projectEntityId: undefined };
    client.setQueryData(key(workspace), catalog);
    expect(client.getQueryData(key({ ...workspace, objectKey: "project" }))).toBeUndefined();
    await expectInvalidates(
      (cache) =>
        invalidateTargets(
          cache,
          domainTargets("tasks", "org", undefined, undefined, { projectId: "a" }),
        ),
      [key(scope)],
      [key({ ...scope, projectEntityId: "b" }), key({ ...scope, organizationId: "other" })],
    );
  } finally {
    client.clear();
  }
});

test("a project switch hides prior fields while loading and treats an empty catalog as ready", async () => {
  const client = new QueryClient();
  const next = Promise.withResolvers<Result>();
  const read = spyOn(objects, "loadFieldAvailability").mockImplementation(() => next.promise);
  client.setQueryData(fieldAvailabilityOptions(scope).queryKey, catalog);
  const view = mount(client);
  try {
    const state = view.result.current;
    if (state.status !== "ready") throw new Error("Expected the loaded project catalog");
    expect(state.supports("private")).toBe(true);
    expect(state.supports("private", "write")).toBe(false);
    view.rerender({ ...scope, projectEntityId: "b" });
    expect(view.result.current).toEqual({ status: "loading" });
    expect(read.mock.calls[0]?.[0].data).toEqual({
      organizationId: "org",
      objectKey: "task",
      projectEntityId: "b",
    });
    next.resolve({ ...catalog, fields: [] });
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    const empty = view.result.current;
    if (empty.status === "ready") expect(empty.supports("private")).toBe(false);
  } finally {
    view.unmount();
    read.mockRestore();
    client.clear();
  }
});

for (const cached of [false, true]) {
  test(`access recheck suppresses ${cached ? "cached" : "in-flight"} fields on revocation`, async () => {
    const client = new QueryClient();
    const old = Promise.withResolvers<Result>();
    const current = Promise.withResolvers<Result>();
    const read = spyOn(objects, "loadFieldAvailability").mockImplementation(() => current.promise);
    if (cached) client.setQueryData(fieldAvailabilityOptions(scope).queryKey, catalog);
    else read.mockImplementationOnce(() => old.promise);
    const view = mount(client);
    try {
      let recheck: Promise<void> | undefined;
      await act(async () => {
        recheck = recheckPrivate(client, privateQueries("org", "user"));
      });
      await waitFor(() => expect(view.result.current).toEqual({ status: "loading" }));
      if (!cached) expect(read.mock.calls[0]?.[0].signal?.aborted).toBe(true);
      await act(async () => {
        current.reject(new ApiError("NOT_FOUND", "No access", 404));
        await recheck;
        old.resolve(catalog);
      });
      await waitFor(() => expect(view.result.current).toEqual({ status: "unavailable" }));
    } finally {
      view.unmount();
      read.mockRestore();
      client.clear();
    }
  });
}
