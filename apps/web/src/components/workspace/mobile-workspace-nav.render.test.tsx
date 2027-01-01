import "@/components/test-support";
import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { act, fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

type NavigationLocation = {
  pathname: string;
  search: {
    workspaceId?: string;
    projectId?: string;
    conversationId?: string;
    date?: string;
    interfaceId?: string;
    record?: string;
  };
};
let location: NavigationLocation = {
  pathname: "/tasks",
  search: { workspaceId: "first", projectId: "first-project" },
};
let pending: NavigationLocation | undefined;
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useLocation: () => pending ?? location,
  useMatches: ({ select }: { select: (matches: NavigationLocation[]) => boolean }) =>
    select([location]),
  Link: ({
    to,
    search,
    children,
  }: {
    to: string;
    search: NavigationLocation["search"];
    children: ReactNode;
  }) => (
    <a href={to} data-destination={JSON.stringify(search)}>
      {children}
    </a>
  ),
}));
await mock.module("@/components/desktop-updates/desktop-updates", () => ({
  DesktopUpdateRail: () => null,
}));
const openSearch = mock((_kind: "all") => {});
await mock.module("@/components/search/workspace-search-request", () => ({
  useWorkspaceSearch: () => ({ openSearch }),
}));
const { MobileWorkspaceNav } = await import("./mobile-workspace-nav");
const { MobileWorkspaceHeader, MobileWorkspaceSearch } = await import("./mobile-workspace-header");
const { MobileWorkspaceControls } =
  await import("@/components/layout/workspace/mobile-workspace-controls");
const { PageSidebarHeader } = await import("@/components/layout/page-layout/page-sidebar");
const { workspaceApps } = await import("./apps/workspace-apps");
const Providers = await appProviders();

function Navigation({
  searchable = false,
  otherWorkspaceCount = 0,
}: {
  searchable?: boolean;
  otherWorkspaceCount?: number;
}) {
  return (
    <Providers>
      <MobileWorkspaceNav
        apps={workspaceApps}
        badges={{}}
        inboxBadge={{ unread: false }}
        otherWorkspaceCount={otherWorkspaceCount}
        switcher={<Button>Switch workspace</Button>}
        userMenu={null}
        searchable={searchable}
      />
    </Providers>
  );
}

test("the Apps tab signals background workspace activity until the count clears", () => {
  const view = render(<Navigation otherWorkspaceCount={2} />);
  try {
    const apps = view.getByRole("button", { name: /^All apps/ });
    expect(apps.getAttribute("aria-label")).toBe("All apps, activity in other workspaces");
    view.rerender(<Navigation />);
    expect(apps.getAttribute("aria-label")).toBe("All apps");
  } finally {
    view.unmount();
  }
});

test("mobile app return destinations stay within their workspace and reselecting the current app clears detail", () => {
  location = {
    pathname: "/tasks",
    search: { workspaceId: "first", projectId: "first-project" },
  };
  const view = render(<Navigation />);
  const destination = (name: string) =>
    view.getByRole("link", { name }).getAttribute("data-destination");
  try {
    act(() => {
      location = {
        pathname: "/messages",
        search: { workspaceId: "first", conversationId: "first-conversation" },
      };
      view.rerender(<Navigation />);
    });
    expect(destination("Tasks")).toBe(
      JSON.stringify({ workspaceId: "first", projectId: "first-project" }),
    );
    expect(destination("Chat")).toBe(JSON.stringify({ workspaceId: "first" }));
    act(() => {
      location = {
        pathname: "/tasks",
        search: { workspaceId: "second", projectId: "second-project" },
      };
      view.rerender(<Navigation />);
    });
    expect(destination("Chat")).toBe(JSON.stringify({ workspaceId: "second" }));
    act(() => {
      location = {
        pathname: "/messages",
        search: { workspaceId: "second", conversationId: "second-conversation" },
      };
      view.rerender(<Navigation />);
    });
    expect(destination("Tasks")).toBe(
      JSON.stringify({ workspaceId: "second", projectId: "second-project" }),
    );
    act(() => {
      location = { pathname: "/tasks", search: { workspaceId: "first" } };
      view.rerender(<Navigation />);
    });
    expect(destination("Chat")).toBe(
      JSON.stringify({ workspaceId: "first", conversationId: "first-conversation" }),
    );
  } finally {
    view.unmount();
  }
});

test.each([
  { name: "Calendar", pathname: "/calendar", search: { date: "2026-12-12" } },
  { name: "Contacts", pathname: "/contacts", search: { section: "people", recordId: "person" } },
  { name: "Interfaces", pathname: "/interfaces", search: { interfaceId: "board" } },
  { name: "Tables", pathname: "/tables", search: { tableId: "leads", viewId: "qualified" } },
])(
  "Apps restores the saved $name view without reopening a temporary record sheet",
  ({ name, pathname, search }) => {
    location = {
      pathname,
      search: { workspaceId: "first", ...search, record: "temporary-record" },
    };
    const view = render(<Navigation />);
    try {
      act(() => {
        location = { pathname: "/messages", search: { workspaceId: "first" } };
        view.rerender(<Navigation />);
      });
      fireEvent.click(view.getByRole("button", { name: "All apps" }));
      const apps = within(view.getByRole("navigation", { name: "All workspace apps" }));
      const destination = () =>
        JSON.parse(apps.getByRole("link", { name }).getAttribute("data-destination")!);
      expect(destination()).toEqual({ workspaceId: "first", ...search });
      act(() => {
        location = { pathname: "/messages", search: { workspaceId: "second" } };
        view.rerender(<Navigation />);
      });
      expect(destination()).toEqual({ workspaceId: "second" });
    } finally {
      view.unmount();
    }
  },
);

test("Apps shows Contacts once from the shared app list", () => {
  location = { pathname: "/messages", search: { workspaceId: "first" } };
  const view = render(<Navigation />);
  try {
    fireEvent.click(view.getByRole("button", { name: "All apps" }));
    const apps = within(view.getByRole("navigation", { name: "All workspace apps" }));
    const contacts = apps.getAllByRole("link", { name: "Contacts" });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.getAttribute("href")).toBe("/contacts");
    expect(contacts[0]?.getAttribute("data-destination")).toBe(
      JSON.stringify({ workspaceId: "first" }),
    );
  } finally {
    view.unmount();
  }
});

test("phone search opens workspace-wide search from app actions and Apps, not the activity bar", () => {
  location = { pathname: "/messages", search: { workspaceId: "first" } };
  openSearch.mockClear();
  const view = render(
    <>
      <MobileWorkspaceHeader />
      <MobileWorkspaceControls value={{ search: <MobileWorkspaceSearch />, switcher: null }}>
        <PageSidebarHeader title="Chat" mobileSearch />
      </MobileWorkspaceControls>
      <Navigation searchable />
    </>,
  );
  try {
    const tabs = within(view.getByRole("navigation", { name: "Apps" }));
    expect(tabs.queryByRole("button", { name: "Search workspace" })).toBeNull();
    const header = view.getByRole("heading", { name: "Chat" }).closest("header")!;
    fireEvent.click(within(header).getByRole("button", { name: "Search workspace" }));
    expect(openSearch.mock.calls).toEqual([["all"]]);
    fireEvent.click(tabs.getByRole("button", { name: "All apps" }));
    const apps = within(view.getByRole("navigation", { name: "All workspace apps" }));
    fireEvent.click(apps.getByRole("button", { name: "Search workspace" }));
    expect(openSearch.mock.calls).toEqual([["all"], ["all"]]);
    expect(view.queryByRole("dialog")).toBeNull();
  } finally {
    view.unmount();
  }
});

test("a pending tab switch does not push the still-visible conversation down", () => {
  location = { pathname: "/messages", search: { conversationId: "conversation" } };
  const header = () => <MobileWorkspaceHeader />;
  const view = render(header());
  try {
    pending = { pathname: "/tasks", search: {} };
    view.rerender(header());
    expect(view.queryByRole("banner")).toBeNull();
    location = pending;
    pending = undefined;
    view.rerender(header());
    expect(view.getByRole("banner")).toBeTruthy();
  } finally {
    pending = undefined;
    view.unmount();
  }
});

test("focused chat removes the workspace header without losing workspace search through Apps", () => {
  location = { pathname: "/messages", search: { workspaceId: "first" } };
  openSearch.mockClear();
  const shell = () => (
    <>
      <MobileWorkspaceHeader />
      <Navigation searchable />
    </>
  );
  const view = render(shell());
  try {
    expect(view.getByRole("banner")).toBeTruthy();
    act(() => {
      location = {
        pathname: "/messages",
        search: { workspaceId: "first", conversationId: "conversation" },
      };
      view.rerender(shell());
    });
    expect(view.queryByRole("banner")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "All apps" }));
    const apps = within(view.getByRole("navigation", { name: "All workspace apps" }));
    fireEvent.click(apps.getByRole("button", { name: "Search workspace" }));
    expect(openSearch.mock.calls).toEqual([["all"]]);
    act(() => {
      location = { pathname: "/messages", search: { workspaceId: "first" } };
      view.rerender(shell());
    });
    expect(view.getByRole("banner")).toBeTruthy();
  } finally {
    view.unmount();
  }
});

test("leaving Settings never puts an empty workspace ID in app destinations", () => {
  location = {
    pathname: "/messages",
    search: { workspaceId: "first", conversationId: "first-conversation" },
  };
  const view = render(<Navigation />);
  try {
    act(() => {
      location = { pathname: "/settings/user", search: {} };
      view.rerender(<Navigation />);
    });
    const expectUnscoped = (link: HTMLElement) => {
      const destination = JSON.parse(link.getAttribute("data-destination")!);
      expect(destination).toEqual({});
    };
    for (const name of ["Chat", "Agents", "Tasks", "Inbox"]) {
      expectUnscoped(view.getByRole("link", { name }));
    }
    fireEvent.click(view.getByRole("button", { name: "All apps" }));
    const apps = view.getByRole("navigation", { name: "All workspace apps" });
    for (const link of apps.querySelectorAll("a")) expectUnscoped(link);
  } finally {
    view.unmount();
  }
});
