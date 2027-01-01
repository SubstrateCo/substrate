import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { calendarAccount, calendarView } from "@/lib/calendar/test-support";
import { queryKeys } from "@/queries/keys";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const childrenOnly = ({ children }: { children: ReactNode }) => children;
const organization = { name: "Workspace", role: "member" };
const needsYou = { requests: [], turns: [], items: [] };
const attention = {
  count: 3,
  organizations: [
    { organizationId: "org", count: 0 },
    { organizationId: "other", count: 3 },
  ],
};
const organizationQuery = {
  queryKey: ["organization", "org"],
  queryFn: async () => organization,
};
const needsYouQuery = { queryKey: ["needs-you"], queryFn: async () => needsYou };
const attentionQuery = { queryKey: ["attention"], queryFn: async () => attention };
const unreadQuery = { queryKey: ["unread"], queryFn: async () => [] };
const preferencesMutation = { mutate: () => {} };
let desktop = true;
const location = { pathname: "/notifications", search: { workspaceId: "org" } };
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    to,
    children,
    activeOptions: _activeOptions,
    activeProps: _activeProps,
    ...props
  }: {
    to: string;
    children: ReactNode;
    activeOptions?: object;
    activeProps?: object;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  Navigate: ({ to }: { to: string }) => <p>Redirect to {to}</p>,
  useNavigate: () => () => {},
  useLocation: () => location,
  useMatches: () => false,
}));
const hotkeys = { ...(await import("@tanstack/react-hotkeys")) };
await mock.module("@tanstack/react-hotkeys", () => ({
  ...hotkeys,
  useHotkeys: () => {},
}));
await mock.module("@/components/search/workspace-tools", () => ({
  WorkspaceSearchProvider: childrenOnly,
  WorkspaceTools: () => null,
}));
await mock.module("@/components/search/workspace-search-request", () => ({
  useWorkspaceSearch: () => ({ openSearch: () => {} }),
}));
await mock.module("@/components/agent-work/workspace-activity", () => ({
  WorkspaceActivity: ({ desktopTarget }: { desktopTarget?: HTMLElement | null }) =>
    desktopTarget ? createPortal(<span>Running agent</span>, desktopTarget) : null,
}));
await mock.module("@/components/agent-work/attention/workspace-attention-dock", () => ({
  WorkspaceAttentionDock: () => null,
}));
await mock.module("@/components/desktop-updates/desktop-updates", () => ({
  DesktopUpdateRail: () => null,
}));
await mock.module("@/components/layout/sheet/workspace-sheets", () => ({
  WorkspaceSheets: childrenOnly,
  WorkspaceSheetLayer: () => null,
}));
await mock.module("@/components/meetings/ringing/meeting-ring-inbox", () => ({
  MeetingRingInbox: () => null,
}));
await mock.module("@/components/organizations/switcher/organization-switcher", () => ({
  OrganizationSwitcher: () => null,
}));
await mock.module("@/components/presence/use-presence", () => ({ useActorPresence: () => ({}) }));
await mock.module("@/components/feedback/actions/action-tooltip", () => ({
  ActionTooltip: childrenOnly,
}));
await mock.module("@/components/workspace/user-menu", () => ({ UserMenu: () => null }));
const shortcuts = { ...(await import("@/components/shortcuts/use-shortcut")) };
await mock.module("@/components/shortcuts/use-shortcut", () => ({
  ...shortcuts,
  useShortcut: () => undefined,
  ariaKeyShortcuts: () => "",
}));
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => ({ enabled: (id: string) => id === "calendar" }),
}));
const media = { ...(await import("@/hooks/media/use-media-query")) };
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => desktop,
}));
const bridges = { ...(await import("@/lib/desktop/bridges")) };
await mock.module("@/lib/desktop/bridges", () => ({
  ...bridges,
  attentionBridge: () => undefined,
  windowBridge: () => undefined,
}));
await mock.module("@/lib/push/app-badge", () => ({ applyAppBadge: async () => {} }));
await mock.module("@/queries/agent-work/bridge/sync", () => ({
  useAgentWorkBridgeSync: () => {},
}));
await mock.module("@/queries/agent-work/server", () => ({
  needsYouOptions: () => needsYouQuery,
}));
await mock.module("@/queries/attention/options", () => ({
  attentionOptions: () => attentionQuery,
}));
await mock.module("@/queries/messaging/unread/read-state", () => ({
  unreadCountsOptions: () => unreadQuery,
}));
await mock.module("@/queries/notifications/preferences", () => ({
  useUpdateAccountNotificationPreferences: () => preferencesMutation,
}));
await mock.module("@/queries/organizations/options", () => ({
  currentOrganizationQueryOptions: () => organizationQuery,
}));
await mock.module("@/queries/realtime/health", () => ({ useRealtimeLive: () => false }));
const { WorkspaceFrame } = await import("./workspace-frame");

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(organizationQuery.queryKey, organization);
  client.setQueryData(["unread"], []);
  client.setQueryData(needsYouQuery.queryKey, needsYou);
  client.setQueryData(attentionQuery.queryKey, attention);
  client.setQueryData(queryKeys.inboxZero("org"), {
    pages: [{ total: 0 }],
    pageParams: [undefined],
  });
  client.setQueryData(queryKeys.calendarSettings("org"), { accounts: [] });
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceFrame userId="viewer" organizationId="org" name="Viewer">
        <p>Private workspace content</p>
      </WorkspaceFrame>
    </QueryClientProvider>,
  );
  return { client, view };
}

test("Contacts stays in the desktop rail after Calendar without optional-app enablement", () => {
  const { client, view } = setup();
  try {
    const apps = view.getByRole("navigation", { name: "Apps" });
    const destinations = [...apps.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    const calendar = destinations.indexOf("/calendar");
    expect(calendar).toBeGreaterThanOrEqual(0);
    expect(destinations[calendar + 1]).toBe("/contacts");
    expect(view.getByRole("link", { name: "Contacts" }).getAttribute("href")).toBe("/contacts");
    expect(view.getByRole("link", { name: "Interfaces" }).getAttribute("href")).toBe("/interfaces");
  } finally {
    view.unmount();
    client.clear();
  }
});

test("the Calendar rail warning clears when the connection recovers", async () => {
  const { client, view } = setup();
  const update = (syncStatus: "reauth_required" | "active") => {
    const calendars = [calendarView({ name: "Work", syncStatus })];
    client.setQueryData(queryKeys.calendarSettings("org"), {
      accounts: [calendarAccount({ credentialAccountId: "account", calendars })],
    });
  };
  try {
    act(() => update("reauth_required"));
    expect(await view.findByRole("link", { name: "Calendar, sync needs attention" })).toBeTruthy();
    act(() => update("active"));
    expect(await view.findByRole("link", { name: "Calendar" })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

for (const mode of ["desktop", "mobile"] as const)
  test(`Inbox Zero keeps the ${mode} Inbox dot until the queue is empty`, async () => {
    desktop = mode === "desktop";
    const { client, view } = setup();
    const update = (total: number) => {
      client.setQueryData(queryKeys.inboxZero("org"), {
        pages: [{ total }],
        pageParams: [undefined],
      });
    };
    try {
      expect(view.getByRole("link", { name: "Inbox" })).toBeTruthy();
      act(() => update(2));
      const inbox = await view.findByRole("link", { name: "Inbox, needs your attention" });
      expect(inbox.querySelector(".bg-primary")).not.toBeNull();
      act(() => update(1));
      await waitFor(() =>
        expect(view.getByRole("link", { name: "Inbox, needs your attention" })).toBeTruthy(),
      );
      act(() => update(0));
      await waitFor(() => expect(view.getByRole("link", { name: "Inbox" })).toBeTruthy());
      expect(view.getByRole("link", { name: "Inbox" }).querySelector(".bg-primary")).toBeNull();
    } finally {
      desktop = true;
      view.unmount();
      client.clear();
    }
  });

test("another workspace's Focus count cannot mark this workspace's Inbox unread", async () => {
  const { client, view } = setup();
  try {
    expect(view.getByRole("link", { name: "Inbox" })).toBeTruthy();
    act(() => {
      client.setQueryData(["attention"], {
        count: 4,
        organizations: [
          { organizationId: "org", count: 1 },
          { organizationId: "other", count: 3 },
        ],
      });
    });
    await waitFor(() =>
      expect(view.getByRole("link", { name: "Inbox, needs your attention" })).toBeTruthy(),
    );
    act(() => {
      client.setQueryData(["needs-you"], {
        requests: [],
        turns: [],
        items: [{ id: "item", userAgentId: "agent", turnId: null }],
      });
    });
    await waitFor(() =>
      expect(view.getByRole("link", { name: "Inbox, needs your action" })).toBeTruthy(),
    );
  } finally {
    view.unmount();
    client.clear();
  }
});

for (const code of ["FORBIDDEN", "BILLING_REQUIRED"] as const)
  test(`a ${code} refresh removes already loaded workspace content`, async () => {
    const { client, view } = setup();
    try {
      expect(view.getByText("Private workspace content")).toBeTruthy();
      act(() => {
        client
          .getQueryCache()
          .find({ queryKey: ["organization", "org"], exact: true })!
          .setState({
            status: "error",
            error: new ApiError(code, "Workspace unavailable", code === "FORBIDDEN" ? 403 : 402),
          });
      });
      await waitFor(() =>
        expect(view.queryByText("Private workspace content") === null).toBe(true),
      );
      if (code === "BILLING_REQUIRED")
        expect(view.getByText("Redirect to /billing-locked")).toBeTruthy();
      else expect(view.queryByRole("button", { name: "Search" })).toBeNull();
    } finally {
      view.unmount();
      client.clear();
    }
  });
