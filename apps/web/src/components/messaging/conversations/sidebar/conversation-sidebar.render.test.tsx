import type { ReactElement, ReactNode } from "react";

import type { SidebarOrganizer } from "./conversation-sidebar";
import { appProviders, isCompiled, renderCounter } from "@/components/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const rows = renderCounter();
// Each sidebar row renders its actions menu once per render; the stand-in counts them.
await mock.module("./conversation-row-actions", () => ({
  ConversationRowActions: ({
    conversation,
    renderRow,
  }: {
    conversation: Conversation;
    renderRow: (menuButton: ReactNode) => ReactElement;
  }) => {
    rows.hit(conversation.id);
    return renderRow(null);
  },
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <a href="/messages">{children}</a>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));
const { ConversationSidebar } = await import("./conversation-sidebar");
const { PageLayout } = await import("@/components/layout/page-layout");
const Providers = await appProviders();
const { withUnreadCounts } = await import("@/components/messaging/workspace/sidebar-unread");

const conversations = Array.from({ length: 40 }, (_, index): Conversation => ({
  id: `c${index}`,
  organizationId: "org",
  kind: "channel",
  subjectEntityId: null,
  name: `channel-${index}`,
  private: false,
  createdBy: "user",
  createdAt: "2026-12-07T09:00:00.000Z",
  subject: null,
  canPost: true,
  archived: false,
  canArchive: false,
  organizations: [],
  partner: false,
  members: [],
  memberCount: 2,
  joined: true,
  sidebarSectionId: null,
  sidebarSortKey: null,
  sidebarHidden: false,
  canShare: true,
  canManage: false,
  canDelete: false,
}));
const organizer: SidebarOrganizer = {
  sections: [],
  onMove: () => {},
  onPlace: () => {},
  onCreate: () => {},
  onRename: () => {},
  onDelete: () => {},
  onReorder: () => {},
  onHide: () => {},
  onRemoved: () => {},
};
const onSelect = () => {};
const conversationLink = () => ({ to: "/messages" as const });
const actions = () => null;

function Sidebar({
  unread,
  selectedId,
  items = conversations,
}: {
  unread: Record<string, number>;
  selectedId?: string;
  items?: Conversation[];
}) {
  const counted = withUnreadCounts(
    items,
    Object.entries(unread).map(([conversationId, count]) => ({
      conversationId,
      unreadCount: count,
      mentionCount: 0,
      badgeCount: count,
    })),
  );
  return (
    <Providers>
      <PageLayout id="messages" aria-label="Messages">
        <ConversationSidebar
          conversations={counted}
          state="ready"
          renderSectionActions={actions}
          onCreateChannel={() => {}}
          viewerId="viewer"
          selectedId={selectedId}
          onSelect={onSelect}
          conversationLink={conversationLink}
          organizer={organizer}
        />
      </PageLayout>
    </Providers>
  );
}

test("the sidebar is the compiled production component", () => {
  expect(isCompiled(ConversationSidebar)).toBe(true);
});

test("partner channels use the opposing logo and fall back when it is missing or fails", () => {
  const shared: Conversation = {
    ...conversations[0]!,
    partner: true,
    organizations: [
      { id: "org", name: "Substrate", logo: "/substrate.png", host: true, own: true },
      { id: "linear", name: "Linear", logo: "/linear.png", host: false, own: false },
    ],
  };
  const view = render(<Sidebar unread={{}} items={[shared]} />);
  const logo = view.getByRole("img", { name: "Linear logo" });
  expect(logo.getAttribute("src")).toBe("/linear.png");
  expect(view.queryByRole("img", { name: "Substrate logo" })).toBeNull();
  fireEvent.error(logo);
  expect(view.queryByRole("img", { name: "Linear logo" })).toBeNull();
  expect(view.getByRole("img", { name: "Partner channel" })).toBeDefined();

  view.rerender(
    <Sidebar
      unread={{}}
      items={[
        {
          ...shared,
          organizations: shared.organizations.map((org) => ({ ...org, logo: null })),
        },
      ]}
    />,
  );
  expect(view.getByRole("img", { name: "Partner channel" })).toBeDefined();
  view.rerender(
    <Sidebar
      unread={{}}
      items={[
        {
          ...shared,
          private: true,
          organizations: shared.organizations.map((org) => ({ ...org, own: !org.own })),
        },
      ]}
    />,
  );
  const hostLogo = view.getByRole("img", { name: "Substrate logo" });
  expect(hostLogo.getAttribute("src")).toBe("/substrate.png");
  fireEvent.error(hostLogo);
  expect(view.getByRole("img", { name: "Private channel" })).toBeDefined();
  view.unmount();
  rows.reset();
});

test("an unread change in one of 40 conversations renders that row only", () => {
  const view = render(<Sidebar unread={{ c1: 1 }} />);
  expect(rows.total()).toBe(40);
  rows.reset();
  act(() => view.rerender(<Sidebar unread={{ c1: 1, c9: 3 }} />));
  expect(rows.counts()).toEqual({ c9: 1 });
  expect(view.getByText("3")).toBeDefined();

  rows.reset();
  act(() => view.rerender(<Sidebar unread={{ c1: 1, c9: 3 }} selectedId="c4" />));
  expect(rows.counts()).toEqual({ c4: 1 });
  view.unmount();
});
