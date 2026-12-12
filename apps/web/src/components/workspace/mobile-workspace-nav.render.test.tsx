import "@/components/test-support";
import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

type NavigationLocation = {
  pathname: string;
  search: { workspaceId?: string; projectId?: string; conversationId?: string };
};
let location: NavigationLocation = {
  pathname: "/tasks",
  search: { workspaceId: "first", projectId: "first-project" },
};
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useLocation: () => location,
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
await mock.module("@/components/context/search/workspace-search-request", () => ({
  useWorkspaceSearch: () => ({ openSearch: () => {} }),
}));
const { MobileWorkspaceNav } = await import("./mobile-workspace-nav");
const { workspaceApps } = await import("./apps/workspace-apps");
const Providers = await appProviders();

function Navigation() {
  return (
    <Providers>
      <MobileWorkspaceNav
        apps={workspaceApps}
        badges={{}}
        inboxBadge={{ unread: false }}
        switcher={null}
        userMenu={null}
        searchable={false}
      />
    </Providers>
  );
}

test("mobile app return destinations stay within their workspace and reselecting the current app clears detail", () => {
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
