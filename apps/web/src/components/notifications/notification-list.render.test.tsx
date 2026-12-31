import "@/components/test-support";
import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AccessDecision } from "@substrate/contracts/attention";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";

import type { ComponentProps, ReactNode } from "react";

import type { FocusAccessRequest } from "./inbox-model";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { request } from "@/lib/agent-work/test-support";
import type { GroupRead } from "@/queries/context/notifications/groups";
import { queryKeys } from "@/queries/keys";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

let live = false;
const attention = { count: 3, organizations: [{ organizationId: "org", count: 1 }] };
const notice = {
  id: "notice",
  groupKey: "thread:root",
  newestCursor: "original-cursor",
  unreadCount: 1,
  kind: "reply",
  entityType: null,
  conversationId: "conversation",
  messageId: "reply",
};
const work = {
  entityId: "task",
  entityType: "task",
  title: "Private assigned work",
  location: "project",
};
const accessRequests: FocusAccessRequest[] = [];
const focus = { updates: [notice], work: [work], routines: [], invitations: [], accessRequests };
let focusResponse = focus;
const needsYou = {
  requests: [request({ payload: { type: "proposal", summary: "Private agent decision" } })],
  turns: [],
  items: [],
};
const agents: AgentStatusView[] = [];
const unread = { unread: true };
const updates = {
  items: [{ ...notice, newestCursor: "updates-cursor" }],
  nextCursor: null,
};
const scope = { organizationId: "org", userId: "viewer" };
const apps = { enabled: () => true };
const needsYouQuery = { queryKey: ["needs-you"], queryFn: async () => needsYou };
const agentStatusQuery = { queryKey: ["agent-status"], queryFn: async () => agents };
const attentionQuery = {
  queryKey: queryKeys.attention("viewer"),
  queryFn: async () => attention,
};
const focusQuery = { queryKey: ["focus"], queryFn: async () => focusResponse };
const updatesQuery = {
  queryKey: ["updates"],
  queryFn: async () => updates,
  initialPageParam: null,
  getNextPageParam: (page: { nextCursor: string | null }) => page.nextCursor ?? undefined,
};
const unreadQuery = { queryKey: ["unread"], queryFn: async () => unread };
type NotificationReadTarget = NonNullable<GroupRead> & { read: boolean };
const mutate = mock((_input: NotificationReadTarget, callbacks?: { onSuccess?: () => void }) =>
  callbacks?.onSuccess?.(),
);
const success = mock(
  (_message: string, _options?: { action: { label: string; onClick: () => void } }) => {},
);
let saveRead: ((target: NotificationReadTarget) => Promise<void>) | undefined;
const readAllMutation = { mutate: mock(), isPending: false };
const accessMutation = {
  mutate: mock(
    (
      _input: { accessRequestId: string; decision: AccessDecision },
      _callbacks?: { onSuccess?: () => void },
    ) => {},
  ),
  isPending: false,
};
await mock.module("sonner", () => ({ toast: { success, error: mock() } }));
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => apps,
}));
await mock.module("@/queries/realtime/health", () => ({ useRealtimeLive: () => live }));
await mock.module("@/queries/pagination/first-page", () => ({ useFirstPageOnLeave: () => {} }));
await mock.module("@/queries/agent-work/needs-you", () => ({ useNeedsYouAgents: () => agents }));
await mock.module("@/queries/agent-work/server", () => ({
  needsYouOptions: () => needsYouQuery,
  agentStatusOptions: () => agentStatusQuery,
}));
await mock.module("@/queries/attention/options", () => ({
  attentionOptions: () => attentionQuery,
  focusOptions: () => focusQuery,
}));
await mock.module("@/queries/context/notifications/groups", () => ({
  notificationGroupsOptions: () => updatesQuery,
  notificationUnreadOptions: () => unreadQuery,
}));
await mock.module("@/queries/context/notifications/mutations", () => ({
  useSetNotificationRead: () => {
    const mutation = useMutation({ mutationFn: saveRead });
    return saveRead ? mutation : { mutate, isPending: false };
  },
  useReadNotifications: () => readAllMutation,
}));
await mock.module("@/queries/attention/access-requests", () => ({
  useAccessRequestDecision: () => accessMutation,
}));
const childrenOnly = ({ children }: { children: ReactNode }) => children;
await mock.module("@/components/layout/page-layout", () => ({
  PageTabBar: childrenOnly,
  PageToolbar: childrenOnly,
  WorkConsoleLayout: ({
    header,
    list,
    detail,
  }: {
    header: ReactNode;
    list: ReactNode;
    detail: ReactNode;
  }) => (
    <>
      {header}
      {list}
      {detail}
    </>
  ),
}));
const zeroPage = {
  config: { revision: 0, defaultView: false, sources: [] },
  total: 4,
  counts: {},
  items: [],
  nextCursor: null,
};
await mock.module("@/queries/inbox-zero", () => ({
  useInboxZero: () => ({ data: { pages: [zeroPage] }, error: null }),
  useConfigureInboxZero: () => ({ mutateAsync: mock() }),
}));
await mock.module("./inbox-zero", () => ({ InboxZero: () => <p>Inbox Zero queue</p> }));
await mock.module("./inbox-zero-settings", () => ({ InboxZeroSettings: () => null }));
type UpdatesModule = typeof import("./inbox-updates");
await mock.module("./inbox-updates", () => ({
  InboxUpdates: ({
    items,
    onOpen,
    onRead,
    pending,
    paging,
  }: ComponentProps<UpdatesModule["InboxUpdates"]>) => (
    <>
      {items.map((item) => (
        <div key={item.id}>
          <Button type="button" onClick={() => onOpen(item.id)}>
            Open source
          </Button>
          <Button type="button" disabled={pending} onClick={() => onRead(item.id, true)}>
            Read update
          </Button>
        </div>
      ))}
      <InboxLoadMore {...paging} label="Show older" />
    </>
  ),
}));
type FocusModule = typeof import("./inbox-focus");
await mock.module("./inbox-focus", () => ({
  InboxFocus: ({
    entries,
    messages,
    work,
    accessRequests,
    onSelect,
    onOpenMessage,
    onReadMessage,
    error,
  }: ComponentProps<FocusModule["InboxFocus"]>) => (
    <>
      <p>{error ? "Missing Focus rows" : "Focus rows retained"}</p>
      {entries.map((entry) => (
        <Button key={entry.id} onClick={() => onSelect({ kind: "decision", entry })}>
          Select {entry.subject}
        </Button>
      ))}
      {messages.map((message) => (
        <div key={message.id}>
          <span>{message.unreadCount} unread</span>
          <Button type="button" onClick={() => onOpenMessage(message.id)}>
            Open source
          </Button>
          <Button type="button" onClick={() => onReadMessage(message.id, true)}>
            Read update
          </Button>
          <Button type="button" onClick={() => onReadMessage(message.id, false)}>
            Unread update
          </Button>
        </div>
      ))}
      {work.map((item) => (
        <Button
          type="button"
          key={item.entityId}
          onClick={() => onSelect({ kind: "work", work: item })}
        >
          Select {item.title}
        </Button>
      ))}
      {accessRequests.map((request) => (
        <Button key={request.id} onClick={() => onSelect({ kind: "access", request })}>
          Select {request.title}
        </Button>
      ))}
    </>
  ),
  FocusDetail: ({
    item,
    onAccessDecision,
    onCompleted,
  }: ComponentProps<FocusModule["FocusDetail"]>) => {
    if (item.kind === "decision") return <p>Decision: {item.entry.subject}</p>;
    if (item.kind === "work")
      return (
        <>
          <p>Detail: {item.work.title}</p>
          {onCompleted && <Button onClick={onCompleted}>Complete</Button>}
        </>
      );
    if (item.kind === "access")
      return (
        <>
          <p>Decision: {item.request.title}</p>
          <Button onClick={() => onAccessDecision(item.request.id, "approve")}>
            Approve access
          </Button>
        </>
      );
    return null;
  },
}));
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const { InboxLoadMore } = await import("./inbox-shell");
const { NotificationList } = await import("./notification-list");

function setup(props: ComponentProps<typeof NotificationList> = {}) {
  focusResponse = focus;
  mutate.mockClear();
  success.mockClear();
  accessMutation.mutate.mockClear();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(needsYouQuery.queryKey, needsYou);
  client.setQueryData(agentStatusQuery.queryKey, agents);
  client.setQueryData(focusQuery.queryKey, focusResponse);
  client.setQueryData(attentionQuery.queryKey, attention);
  client.setQueryData(unreadQuery.queryKey, unread);
  client.setQueryData(updatesQuery.queryKey, {
    pages: [updates],
    pageParams: [null],
  });
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceScopeContext value={scope}>
        <TooltipProvider>
          <NotificationList {...props} />
        </TooltipProvider>
      </WorkspaceScopeContext>
    </QueryClientProvider>,
  );
  return { client, view };
}

test("notification pagination blocks refresh clicks without showing next-page progress", async () => {
  const response = Promise.withResolvers<typeof updates>();
  const fetch = spyOn(updatesQuery, "queryFn").mockImplementation(() => response.promise);
  const { client, view } = setup({ tab: "updates" });
  const page = { ...updates, nextCursor: "older" };
  try {
    act(() => {
      client.setQueryData(updatesQuery.queryKey, { pages: [page], pageParams: [null] });
      void client.refetchQueries({ queryKey: updatesQuery.queryKey });
    });
    const button = await view.findByRole("button", { name: "Show older" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(true));
    expect(button.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(button);
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => client.cancelQueries({ queryKey: updatesQuery.queryKey }));
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"));
    expect(button.hasAttribute("disabled")).toBe(true);
  } finally {
    fetch.mockRestore();
    view.unmount();
    client.clear();
    response.resolve(updates);
  }
});

test("Inbox Zero default opens the queue, but an explicit tab wins and tab changes are navigable", () => {
  zeroPage.config.defaultView = true;
  const onTabChange = mock();
  const first = setup();
  try {
    expect(first.view.getByText("Inbox Zero queue")).toBeTruthy();
    expect(
      first.view.getByRole("tab", { name: "Inbox Zero 4" }).getAttribute("aria-selected"),
    ).toBe("true");
  } finally {
    first.view.unmount();
    first.client.clear();
  }
  const second = setup({ tab: "updates", onTabChange });
  try {
    expect(second.view.queryByText("Inbox Zero queue")).toBeNull();
    fireEvent.mouseDown(second.view.getByRole("tab", { name: "Inbox Zero 4" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(onTabChange).toHaveBeenCalledWith("zero");
  } finally {
    second.view.unmount();
    second.client.clear();
    zeroPage.config.defaultView = false;
  }
});

test("opening another update reads it quietly and preserves Undo for the pending manual read", async () => {
  const manual = Promise.withResolvers<void>();
  const save = mock((target: NotificationReadTarget) =>
    target.groupKey === notice.groupKey && target.read ? manual.promise : Promise.resolve(),
  );
  saveRead = (target) => save(target);
  const { client, view } = setup({ tab: "updates" });
  try {
    const other = { ...notice, groupKey: "thread:other", newestCursor: "other-cursor" };
    act(() => {
      client.setQueryData(updatesQuery.queryKey, {
        pages: [{ ...updates, items: [...updates.items, other] }],
        pageParams: [null],
      });
    });
    await waitFor(() => expect(view.getAllByText("Read update")).toHaveLength(2));
    const [first, second] = view.getAllByText("Read update");
    fireEvent.click(first!);
    await waitFor(() => expect(second!.hasAttribute("disabled")).toBe(true));
    fireEvent.click(view.getAllByText("Open source")[1]!);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        groupKey: other.groupKey,
        through: other.newestCursor,
        read: true,
      }),
    );
    expect(success).not.toHaveBeenCalled();
    expect(second!.hasAttribute("disabled")).toBe(true);
    manual.resolve();
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    act(() => success.mock.calls[0]![1]!.action.onClick());
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        groupKey: notice.groupKey,
        through: "updates-cursor",
        read: false,
      }),
    );
  } finally {
    saveRead = undefined;
    view.unmount();
    manual.resolve();
    client.clear();
  }
});

for (const section of ["Focus", "Updates"] as const)
  for (const realtime of [false, true])
    test(`opening a source reads quietly; triage and undo keep the original cursor (${section}, live: ${realtime})`, async () => {
      live = realtime;
      const { client, view } = setup();
      const invalidates = spyOn(client, "invalidateQueries");
      const through = section === "Focus" ? "new-focus-cursor" : "updates-cursor";
      try {
        fireEvent.mouseDown(view.getByRole("tab", { name: "Updates" }), {
          button: 0,
          ctrlKey: false,
        });
        if (section === "Focus") {
          fireEvent.mouseDown(view.getByRole("tab", { name: /^Focus/ }), {
            button: 0,
            ctrlKey: false,
          });
          act(() => {
            client.setQueryData(focusQuery.queryKey, {
              ...focus,
              updates: [{ ...notice, newestCursor: through, unreadCount: 2 }],
            });
          });
          await view.findByText("2 unread");
          fireEvent.click(view.getByRole("button", { name: "Unread update" }));
          expect(mutate).not.toHaveBeenCalled();
          expect(success).not.toHaveBeenCalled();
        }
        fireEvent.click(view.getByRole("button", { name: "Open source" }));
        expect(mutate.mock.calls[0]?.[0]).toEqual({
          groupKey: "thread:root",
          through,
          read: true,
        });
        expect(success).not.toHaveBeenCalled();
        fireEvent.click(view.getByRole("button", { name: "Read update" }));
        expect(mutate.mock.calls[1]?.[0]).toEqual({
          groupKey: "thread:root",
          through,
          read: true,
        });
        expect(success).toHaveBeenCalledTimes(1);
        expect(success.mock.calls[0]![1]!.action.label).toBe("Undo");
        act(() => {
          focusResponse = {
            ...focus,
            updates: [{ ...notice, newestCursor: "later-arrival" }],
          };
          client.setQueryData(focusQuery.queryKey, focusResponse);
          client.setQueryData(updatesQuery.queryKey, {
            pages: [{ ...updates, items: [{ ...notice, newestCursor: "later-update" }] }],
            pageParams: [null],
          });
        });
        act(() => success.mock.calls[0]![1]!.action.onClick());
        expect(mutate.mock.calls.at(-1)?.[0]).toEqual({
          groupKey: "thread:root",
          through,
          read: false,
        });
        expect(invalidates.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
          realtime ? [] : Array(3).fill(queryKeys.attention("viewer")),
        );
      } finally {
        invalidates.mockRestore();
        view.unmount();
        client.clear();
      }
    });

for (const query of [focusQuery, needsYouQuery])
  test(`a denied ${query.queryKey[0]} refresh reports failure despite retained cache data`, async () => {
    const { client, view } = setup();
    try {
      fireEvent.click(
        view.getByRole("button", {
          name:
            query === focusQuery ? "Select Private assigned work" : "Select Private agent decision",
        }),
      );
      act(() => {
        client
          .getQueryCache()
          .find({ queryKey: query.queryKey, exact: true })!
          .setState({
            status: "error",
            error: new ApiError("FORBIDDEN", "Access denied.", 403),
          });
      });
      await waitFor(() => expect(view.queryByText("Missing Focus rows") !== null).toBe(true));
      if (query === focusQuery) {
        expect(view.queryByText("Detail: Private assigned work") === null).toBe(true);
        expect(view.queryByRole("button", { name: "Select Private assigned work" }) === null).toBe(
          true,
        );
        expect(view.queryByRole("button", { name: "Read update" }) === null).toBe(true);
      } else {
        expect(view.queryByText("Decision: Private agent decision") === null).toBe(true);
        expect(view.queryByRole("button", { name: "Select Private agent decision" }) === null).toBe(
          true,
        );
      }
    } finally {
      view.unmount();
      client.clear();
    }
  });

test("failed refreshes retain loaded Focus rows, but missing data reports the failure", async () => {
  const { client, view } = setup();
  try {
    fireEvent.click(view.getByRole("button", { name: "Select Private assigned work" }));
    expect(view.getByRole("button", { name: "Complete" })).toBeDefined();
    act(() => {
      client
        .getQueryCache()
        .find({ queryKey: ["focus"], exact: true })!
        .setState({
          status: "error",
          error: new Error("Refresh failed"),
        });
    });
    await waitFor(() => expect(view.queryByRole("button", { name: "Complete" })).toBeNull());
    expect(view.getByText("Focus rows retained")).toBeTruthy();
    expect(view.getByRole("button", { name: "Select Private assigned work" })).toBeTruthy();
    act(() => {
      client
        .getQueryCache()
        .find({ queryKey: ["focus"], exact: true })!
        .setState({
          data: undefined,
        });
    });
    await waitFor(() => expect(view.getByText("Missing Focus rows")).toBeTruthy());
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a selected Focus detail disappears when the refreshed access-filtered list removes its record", async () => {
  const { client, view } = setup();
  try {
    fireEvent.click(view.getByRole("button", { name: "Select Private assigned work" }));
    expect(view.getByText("Detail: Private assigned work")).toBeTruthy();
    focusResponse = {
      ...focus,
      work: [{ ...work, entityId: "other-task", title: "Other assigned work" }],
    };
    await client.refetchQueries({ queryKey: focusQuery.queryKey, exact: true });
    // A failing DOM-node assertion traverses attached React state on every retry.
    await waitFor(() =>
      expect(view.queryByText("Detail: Private assigned work") === null).toBe(true),
    );
    expect(view.queryByRole("button", { name: "Select Private assigned work" }) === null).toBe(
      true,
    );
    expect(view.getByRole("button", { name: "Select Other assigned work" })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("finishing an access decision does not close the next request selected while it was saving", async () => {
  const { client, view } = setup();
  const request = (id: string, title: string): FocusAccessRequest => ({
    id,
    title,
    resourceEntityId: id,
    requesterName: "Jordan Lee",
    level: "edit",
    reason: "Prepare the launch.",
    createdAt: "2026-12-14T09:00:00.000Z",
  });
  try {
    act(() => {
      focusResponse = {
        ...focus,
        accessRequests: [request("first", "First request"), request("next", "Next request")],
      };
      client.setQueryData(focusQuery.queryKey, focusResponse);
    });
    fireEvent.click(await view.findByRole("button", { name: "Select First request" }));
    fireEvent.click(view.getByRole("button", { name: "Approve access" }));
    fireEvent.click(view.getByRole("button", { name: "Select Next request" }));
    act(() => accessMutation.mutate.mock.calls[0]![1]!.onSuccess?.());
    expect(view.queryByText("Decision: Next request") !== null).toBe(true);
  } finally {
    view.unmount();
    client.clear();
  }
});
