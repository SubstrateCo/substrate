import "@/components/test-support";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";

import { useState } from "react";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";

const reads: string[] = [];
const tasksApi = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...tasksApi,
  getProject: async ({ data }: { data: { projectEntityId: string } }) => {
    reads.push(data.projectEntityId);
    return { project: { entityId: data.projectEntityId }, tasks: [] };
  },
}));
const messagingApi = { ...(await import("@/api/messaging/requests")) };
await mock.module("@/api/messaging/requests", () => ({
  ...messagingApi,
  listMessages: async () => {
    reads.push("history");
    return [];
  },
}));

const { SearchResult } = await import("./search-result");
const { searchResultItems } = await import("./search-items");
const { Command, CommandInput, CommandList } = await import("@/components/ui/command");
const { projectQueryOptions } = await import("@/queries/tasks/options");
const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  reads.length = 0;
  vi.useRealTimers();
});

function fixture() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  clients.push(client);
  const root = createRootRoute();
  const tasks = createRoute({ getParentRoute: () => root, path: "/tasks" });
  const messages = createRoute({ getParentRoute: () => root, path: "/messages" });
  const router = createRouter({
    routeTree: root.addChildren([tasks, messages]),
    history: createMemoryHistory({ initialEntries: ["/tasks"] }),
  });
  const items = searchResultItems(
    [
      {
        id: "task",
        title: "Call customer",
        kind: "task" as const,
        location: "first",
        locationTitle: "Hidden project",
        status: "completed" as const,
      },
      { id: "first", title: "First project", kind: "project" as const },
      { id: "second", title: "Second project", kind: "project" as const },
      {
        id: "channel",
        title: "Unjoined channel",
        kind: "channel" as const,
        membership: "none" as const,
        conversationId: "channel",
      },
    ],
    "org",
    { entityEnabled: () => true },
  );
  function Results() {
    const [selected, setSelected] = useState("channel");
    return (
      <Command label="Search" shouldFilter={false} value={selected} onValueChange={setSelected}>
        <CommandInput aria-label="Search" />
        <CommandList>
          {items.map((item) => (
            <SearchResult
              key={item.id}
              item={item}
              selected={selected === item.id}
              query=""
              joining={false}
              onJoin={() => {}}
            />
          ))}
        </CommandList>
      </Command>
    );
  }
  const view = render(
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <Results />
      </RouterContextProvider>
    </QueryClientProvider>,
  );
  const input = view.getByRole("combobox", { name: "Search" });
  input.focus();
  vi.useFakeTimers();
  return { client, view, input };
}

test("search keeps task navigation without unavailable project and status text", () => {
  const { view } = fixture();
  expect(view.getByText("Call customer").closest("a")?.href).toContain("record=task");
  expect(view.queryByText(/Hidden project|Completed/)).toBeNull();
});

test("search keyboard intent warms only the sustained highlighted result while focus stays in the input", async () => {
  const f = fixture();
  await act(() => advanceTimersAsync(150));
  expect(reads).toEqual([]);
  fireEvent.keyDown(f.input, { key: "ArrowUp" });
  await act(() => advanceTimersAsync(20));
  fireEvent.keyDown(f.input, { key: "ArrowUp" });
  await act(() => advanceTimersAsync(20));
  fireEvent.keyDown(f.input, { key: "ArrowDown" });
  await act(() => advanceTimersAsync(150));
  expect(document.activeElement).toBe(f.input);
  expect(reads).toEqual(["second"]);
  expect((await f.client.query(projectQueryOptions("org", "second"))).project.entityId).toBe(
    "second",
  );
  expect(reads).toEqual(["second"]);
});

test("an unjoined channel's highlighted search result cannot prefetch message history", async () => {
  const f = fixture();
  fireEvent.mouseEnter(f.view.getByRole("link", { name: "Channel: Unjoined channel" }));
  await act(() => advanceTimersAsync(150));
  expect(reads).toEqual([]);
});
