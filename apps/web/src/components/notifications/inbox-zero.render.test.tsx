import "@/components/test-support";
import type { InboxPage } from "@substrate/contracts/inbox-zero";
import type { TasksWrite } from "@substrate/contracts/tasks/input";

import { QueryClient, QueryClientProvider, useInfiniteQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { TaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let tasksEnabled = true;
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => ({ enabled: () => tasksEnabled }),
}));
type CompletePatch = Pick<
  Extract<TasksWrite, { action: "updateTask" }>,
  "taskEntityId" | "status" | "variant"
>;
const complete = mock((_patch: CompletePatch, callbacks: { onSuccess: () => void }) =>
  callbacks.onSuccess(),
);
const settle = mock((_settled: boolean, callbacks: { onSuccess: () => void }) =>
  callbacks.onSuccess(),
);
await mock.module("@/queries/tasks/mutations", () => ({
  useTaskUpdate: () => ({ mutate: complete, isPending: false }),
}));
await mock.module("@/queries/messaging/messages/mutations", () => ({
  useMessageMutations: () => ({ settle: { mutate: settle, isPending: false, error: null } }),
}));
await mock.module("@/components/links/intent-link", () => ({
  IntentLink: ({
    children,
    to,
    intent: _intent,
    ...props
  }: {
    children: ReactNode;
    to: string;
    intent?: { id: string };
  }) => (
    <a {...props} href={to}>
      {children}
    </a>
  ),
}));
await mock.module("@/lib/navigation/record-links", () => ({
  recordLink: (organizationId: string, target: { entityId: string }) => ({
    to: `/record/${target.entityId}?workspaceId=${organizationId}`,
  }),
  messageLink: (organizationId: string, conversationId: string, messageId: string) => ({
    to: `/messages?workspaceId=${organizationId}&conversationId=${conversationId}&messageId=${messageId}`,
  }),
}));
const { InboxZero, InboxZeroPage } = await import("./inbox-zero");
const source = {
  id: "tasks",
  name: "My tasks",
  enabled: true,
  kind: "tasks" as const,
  projectId: null,
};
const page: InboxPage = {
  config: {
    revision: 1,
    defaultView: false,
    sources: [
      source,
      {
        id: "channel",
        name: "Release",
        kind: "channel",
        conversationId: "conversation",
        enabled: true,
      },
      { ...source, id: "empty", name: "Personal", projectId: "personal" },
    ],
  },
  total: 2,
  counts: { tasks: 1, channel: 1, empty: 0 },
  nextCursor: null,
  items: [
    {
      sourceId: "tasks",
      kind: "task",
      entityId: "task",
      title: "Ship release",
      projectId: "project",
      projectName: "Launch",
      dueDate: null,
      status: "in_progress",
      completion: { variant: { stateId: "done", expectedRevision: 1, expectedVersion: 2 } },
    },
    {
      sourceId: "channel",
      kind: "thread",
      conversationId: "conversation",
      messageId: "root",
      excerpt: "Ready to launch?",
      authorName: "Sam",
      createdAt: "2026-12-01T12:00:00.000Z",
    },
  ],
};

function Providers({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const [fallback] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client ?? fallback}>
      <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
        <TooltipProvider>
          <TaskPreviewFields
            value={{
              project: true,
              status: true,
              dueDate: true,
              assignee: true,
              priority: true,
              parent: true,
              description: true,
            }}
          >
            {children}
          </TaskPreviewFields>
        </TooltipProvider>
      </WorkspaceScopeContext>
    </QueryClientProvider>
  );
}

test("queue actions use the supplied completion and warn before settling for everyone without opening a row", () => {
  complete.mockClear();
  settle.mockClear();
  const onChanged = mock();
  const view = render(
    <Providers>
      <InboxZeroPage page={page} onChanged={onChanged} />
    </Providers>,
  );
  try {
    const taskLink = view.getByRole("link", { name: "Ship release" });
    expect(taskLink.getAttribute("href")).toBe("/record/task?workspaceId=org");
    const threadLink = view.getByRole("link", { name: "Ready to launch?" });
    expect(threadLink.getAttribute("href")).toContain("messageId=root");
    taskLink.focus();
    fireEvent.keyDown(taskLink, { key: "ArrowDown" });
    expect(document.activeElement).toBe(threadLink);
    expect(complete).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
    expect(within(taskLink).queryByRole("button")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Complete" }));
    expect(complete.mock.calls[0]?.[0]).toEqual({
      taskEntityId: "task",
      variant: { stateId: "done", expectedRevision: 1, expectedVersion: 2 },
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByRole("button", { name: "Settle" }));
    expect(settle).not.toHaveBeenCalled();
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getByText(/for everyone and can complete work/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(settle).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Settle" }));
    fireEvent.click(
      within(view.getByRole("dialog")).getByRole("button", { name: "Settle thread" }),
    );
    expect(settle.mock.calls[0]?.[0]).toBe(true);
    expect(onChanged).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
  }
});

test("an off-page source is not marked clear and disabling Tasks removes cached task content", () => {
  const current = { ...page, items: page.items.filter((item) => item.kind === "thread") };
  const view = render(
    <Providers>
      <InboxZeroPage page={current} onChanged={() => {}} />
    </Providers>,
  );
  try {
    expect(view.getByText("Open items are on another page.")).toBeTruthy();
    expect(view.getAllByText("Clear")).toHaveLength(1);
    tasksEnabled = false;
    view.rerender(
      <Providers>
        <InboxZeroPage page={page} onChanged={() => {}} />
      </Providers>,
    );
    expect(view.queryByText("Ship release")).toBeNull();
    expect(view.queryByText("My tasks")).toBeNull();
    expect(view.getByText("Ready to launch?")).toBeTruthy();
  } finally {
    tasksEnabled = true;
    view.unmount();
  }
});

test("paging advances on demand, returns to loaded pages, and access loss removes cached queue rows", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  let denied = false;
  const load = mock(async ({ pageParam }: { pageParam: string | null }) => {
    if (denied) throw Object.assign(new Error("Denied"), { status: 403 });
    return pageParam
      ? { ...page, items: [page.items[1]!], nextCursor: null }
      : { ...page, items: [page.items[0]!], nextCursor: "next" };
  });
  function Queue() {
    const query = useInfiniteQuery({
      queryKey: ["queue"],
      initialPageParam: null,
      queryFn: load,
      getNextPageParam: (result: InboxPage) => result.nextCursor,
    });
    return <InboxZero query={query} />;
  }
  const view = render(
    <Providers client={client}>
      <Queue />
    </Providers>,
  );
  try {
    await view.findByText("Ship release");
    fireEvent.click(view.getByRole("button", { name: "Next page" }));
    await view.findByText("Ready to launch?");
    expect(view.queryByText("Ship release")).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
    fireEvent.click(view.getByRole("button", { name: "Previous page" }));
    await view.findByText("Ship release");
    expect(load).toHaveBeenCalledTimes(2);
    denied = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["queue"] });
    });
    await waitFor(() => expect(view.queryByText("Ship release")).toBeNull());
    expect(view.queryByText("Ready to launch?")).toBeNull();
    expect(view.getByText("Couldn't load Inbox Zero")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});
