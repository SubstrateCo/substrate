import "@/components/test-support";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { taskQueryOptions } from "./options";
import { useTaskIntent } from "./use-task-intent";
import { Button } from "@/components/ui/button";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function fixture() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  const reads: string[] = [];
  const load = async ({ data }: { data: { organizationId: string; taskEntityId: string } }) => {
    reads.push(`${data.organizationId}:${data.taskEntityId}`);
    return { description: `Description ${reads.length}` };
  };
  function List() {
    const intent = useTaskIntent("org", load);
    return (
      <section {...intent}>
        <Button
          data-task-intent="first"
          onClick={() => void client.query(taskQueryOptions("org", "first", load))}
        >
          <span>First task</span>
        </Button>
        <Button data-task-intent="second">Second task</Button>
        <Button>Change status</Button>
      </section>
    );
  }
  const view = render(
    <QueryClientProvider client={client}>
      <List />
    </QueryClientProvider>,
  );
  return {
    client,
    reads,
    view,
    first: view.getByRole("button", { name: "First task" }),
    second: view.getByRole("button", { name: "Second task" }),
    close() {
      view.unmount();
      client.clear();
    },
  };
}

test("task intent loads nothing on mount or a fast sweep, and reuses a settled hover when opened", async () => {
  const f = fixture();
  try {
    await act(() => advanceTimersAsync(1_000));
    expect(f.reads).toEqual([]);
    for (let index = 0; index < 20; index++) {
      fireEvent.pointerOver(f.first, { pointerType: "mouse" });
      await act(() => advanceTimersAsync(20));
      fireEvent.pointerOut(f.first, { pointerType: "mouse" });
    }
    expect(f.reads).toEqual([]);
    fireEvent.pointerOver(f.first, { pointerType: "mouse" });
    await act(() => advanceTimersAsync(150));
    expect(f.reads).toEqual(["org:first"]);
    fireEvent.click(f.first);
    await act(() => advanceTimersAsync(1));
    expect(f.reads).toEqual(["org:first"]);
    expect(f.client.getQueryData(queryKeys.task("org", "first"))).toEqual({
      description: "Description 1",
    });
  } finally {
    f.close();
  }
});

test("task intent ignores touch, status controls, pointer presses and disposed targets", async () => {
  const f = fixture();
  try {
    fireEvent.pointerOver(f.first, { pointerType: "touch" });
    await act(() => advanceTimersAsync(150));
    fireEvent.pointerOver(f.view.getByRole("button", { name: "Change status" }), {
      pointerType: "mouse",
    });
    await act(() => advanceTimersAsync(150));
    fireEvent.pointerOver(f.first, { pointerType: "mouse" });
    fireEvent.pointerDown(f.first, { pointerType: "mouse" });
    fireEvent.focus(f.first);
    fireEvent.pointerUp(f.first, { pointerType: "mouse" });
    await act(() => advanceTimersAsync(150));
    fireEvent.pointerOver(f.second, { pointerType: "mouse" });
    f.view.unmount();
    await act(() => advanceTimersAsync(150));
    expect(f.reads).toEqual([]);
  } finally {
    f.client.clear();
  }
});

test("task keyboard intent follows the focused task and does not bypass invalidation", async () => {
  const f = fixture();
  try {
    fireEvent.focus(f.first);
    await act(() => advanceTimersAsync(50));
    fireEvent.blur(f.first);
    fireEvent.focus(f.second);
    await act(() => advanceTimersAsync(150));
    expect(f.reads).toEqual(["org:second"]);
    fireEvent.blur(f.second);
    fireEvent.focus(f.first);
    await act(() => advanceTimersAsync(150));
    await f.client.invalidateQueries({ queryKey: queryKeys.task("org", "first") });
    fireEvent.click(f.first);
    await act(() => advanceTimersAsync(1));
    expect(f.reads).toEqual(["org:second", "org:first", "org:first"]);
    expect(f.client.getQueryData(queryKeys.task("org", "first"))).toEqual({
      description: "Description 3",
    });
  } finally {
    f.close();
  }
});
