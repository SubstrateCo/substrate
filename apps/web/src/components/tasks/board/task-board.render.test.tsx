import { taskStatusLabels, taskStatusValues } from "@substrate/contracts/tasks";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import type { Task } from "../types";
import { renderCounter } from "@/components/test-support";
import { act, fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const cards = renderCounter();
// Each card calls useDraggable once per render with its task ID, which counts the card renders.
const dnd = { ...(await import("@dnd-kit/core")) };
const { useDraggable } = dnd;
await mock.module("@dnd-kit/core", () => ({
  ...dnd,
  useDraggable: (args: Parameters<typeof useDraggable>[0]) => {
    cards.hit(String(args.data?.taskId ?? args.id));
    return useDraggable(args);
  },
}));
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TaskBoard } = await import("./task-board");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");

function BoardProviders({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient());
  const [router] = useState(() => {
    const root = createRootRoute();
    const tasksRoute = createRoute({ getParentRoute: () => root, path: "/tasks" });
    return createRouter({
      routeTree: root.addChildren([tasksRoute]),
      history: createMemoryHistory({ initialEntries: ["/tasks"] }),
    });
  });
  return (
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
          <TooltipProvider>{children}</TooltipProvider>
        </WorkspaceScopeContext>
      </RouterContextProvider>
    </QueryClientProvider>
  );
}

const day = (index: number) => `2026-12-${String(index + 1).padStart(2, "0")}`;
const tasks: Task[] = Array.from({ length: 28 }, (_, index) => ({
  entityId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  projectEntityId: "project",
  parentTaskEntityId: null,
  title: `Task ${index}`,
  status: taskStatusValues[index % taskStatusValues.length]!,
  priority: "medium",
  assigneeActorEntityId: null,
  dueDate: day(index),
}));
const onSelect = () => {};
const onStatusChange = () => {};

function Board({ list, selectedId = null }: { list: Task[]; selectedId?: string | null }) {
  return (
    <BoardProviders>
      <TaskBoard
        tasks={list}
        // A new cue object per task on every render, as the task list builds them.
        cues={() => ({ assignee: undefined, parentTitle: undefined, blocked: false })}
        selectedId={selectedId}
        onSelect={onSelect}
        onStatusChange={onStatusChange}
        statusPending={false}
      />
    </BoardProviders>
  );
}

test("a patched task renders its own card, not all 28", () => {
  const view = render(<Board list={tasks} />);
  expect(cards.total()).toBe(28);
  cards.reset();
  const patched = tasks.map((task, index) => (index === 5 ? { ...task, title: "Patched" } : task));
  act(() => view.rerender(<Board list={patched} />));
  expect(cards.counts()).toEqual({ [tasks[5]!.entityId]: 1 });
  expect(view.getByText("Patched")).toBeDefined();

  cards.reset();
  act(() => view.rerender(<Board list={patched} selectedId={tasks[3]!.entityId} />));
  expect(cards.counts()).toEqual({ [tasks[3]!.entityId]: 1 });
  view.unmount();
});

test("invalid status and priority keep the card visible without a status action", () => {
  const invalid = { ...tasks[0]! };
  Reflect.set(invalid, "status", "constructor");
  Reflect.set(invalid, "priority", "constructor");
  const view = render(<Board list={[invalid]} />);
  expect(view.getByRole("link", { name: `Open ${invalid.title}` })).toBeDefined();
  expect(view.queryByRole("button", { name: /Change status/ })).toBeNull();
  view.unmount();
  cards.reset();
});

test("board status columns avoid repeated full-lane filtering and keep task order", () => {
  let statusReads = 0;
  const list = tasks.map((task) => ({
    ...task,
    get status() {
      statusReads++;
      return task.status;
    },
  }));

  const view = render(<Board list={list} />);
  for (const status of taskStatusValues) {
    const column = within(view.getByRole("list", { name: `${taskStatusLabels[status]} tasks` }));
    expect(column.getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual(
      tasks.flatMap((task) => (task.status === status ? [`Open ${task.title}`] : [])),
    );
  }
  view.unmount();
  // Include card rendering as well as column assignment.
  expect(statusReads).toBeLessThanOrEqual(3 * tasks.length);
});

test("collapsing one assignee leaves the other lanes open and can be reversed", () => {
  const assigned = { ...tasks[0]!, assigneeActorEntityId: "alex" };
  const view = render(
    <BoardProviders>
      <TaskBoard
        tasks={[assigned, tasks[1]!]}
        swimlane="assignee"
        actors={[
          {
            entityId: "alex",
            name: "Alex",
            image: null,
            avatar: null,
            type: "human",
            assignable: true,
            email: null,
          },
        ]}
        cues={() => ({ assignee: undefined, parentTitle: undefined, blocked: false })}
        selectedId={null}
        onSelect={onSelect}
        statusPending={false}
      />
    </BoardProviders>,
  );
  const alex = view.getByRole("button", { name: "Alex 1" });
  expect(alex.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(alex);
  expect(alex.getAttribute("aria-expanded")).toBe("false");
  expect(view.queryByRole("link", { name: `Open ${assigned.title}` })).toBeNull();
  expect(view.getByRole("link", { name: `Open ${tasks[1]!.title}` })).toBeDefined();
  fireEvent.click(alex);
  expect(view.getByRole("link", { name: `Open ${assigned.title}` })).toBeDefined();
  view.unmount();
});
