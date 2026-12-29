import { appProviders } from "@/components/test-support";
import type { Conversation } from "@/lib/messaging/conversations";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let status = "loading";
await mock.module("../messages/use-message-history", () => ({
  useMessageStream: () => ({ messages: {}, rows: [], resource: { status } }),
}));
await mock.module("../threads/thread-pane", () => ({ ConversationAside: () => null }));
await mock.module("../composer/composer", () => ({ Composer: () => null }));
await mock.module("./conversation-source", () => ({
  DiscussionSubjectLink: () => "Discussion",
  DiscussionSubjectIcon: () => null,
  DiscussionOrigin: () => null,
  ConversationRecordSheet: () => null,
}));
await mock.module("./members/add-members-dialog", () => ({
  AddMembersDialog: () => <div role="dialog">Add agents</div>,
}));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  useRouter: () => ({}),
}));
const Providers = await appProviders({ scope: { organizationId: "org", userId: "viewer" } });
const { ConversationPane } = await import("./conversation-pane");

test.each(["conversation", "comment"] as const)(
  "revoking %s access dismisses the member dialog even after access returns",
  (access) => {
    const conversation: Conversation = {
      id: "discussion",
      organizationId: "org",
      kind: "discussion",
      name: "Discussion",
      subjectEntityId: "task",
      subject: { entityType: "task", entityId: "task", title: "Task", location: null },
      createdBy: "viewer",
      createdAt: "2026-12-07T09:00:00.000Z",
      private: false,
      archived: false,
      partner: false,
      members: [],
      memberCount: 0,
      organizations: [],
      joined: true,
      sidebarSectionId: null,
      sidebarSortKey: null,
      sidebarHidden: false,
      canArchive: false,
      canShare: false,
      canManage: false,
      canDelete: false,
      canPost: true,
    };
    const pane = (canPost = true) => (
      <Providers>
        <ConversationPane conversation={{ ...conversation, canPost }} />
      </Providers>
    );
    const view = render(pane());
    fireEvent.click(view.getByRole("button", { name: "Add people and agents" }));
    expect(view.getByRole("dialog")).toBeTruthy();
    if (access === "conversation") status = "unavailable";
    view.rerender(pane(access !== "comment"));
    expect(view.queryByRole("dialog")).toBeNull();
    status = "loading";
    view.rerender(pane());
    expect(view.queryByRole("dialog")).toBeNull();
    view.unmount();
  },
);
