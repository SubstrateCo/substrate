import type { Message } from "@/api/messaging/requests";
import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

afterEach(() => {
  cleanup();
  touch = false;
});

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useSearch: () => false,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
const settle = mock();
await mock.module("@/queries/messaging/messages/mutations", () => ({
  useMessageMutations: () => ({ remove: {}, settle: { mutate: settle, isPending: false } }),
  useMoveThread: () => ({}),
}));
const reactions = { ...(await import("@/queries/messaging/messages/reactions")) };
await mock.module("@/queries/messaging/messages/reactions", () => ({
  ...reactions,
  useToggleReaction: () => ({ mutate: mock(), isPending: false }),
}));
let touch = false;
await mock.module("@/hooks/use-media-query", () => ({
  useMediaQuery: () => touch,
}));
await mock.module("./message-actions", () => ({
  useMessageActions: () => [],
}));
await mock.module("./message-interactions", () => ({
  MessageToolbar: () => <Button>Message toolbar</Button>,
  MessageActionsMenu: () => <Button>More message actions</Button>,
  MessageReactions: () => <Button>Message reactions and replies</Button>,
  MessageRepliesLink: () => <Button>Replies</Button>,
  MessageActionSheet: () => <Button>Touch actions</Button>,
}));
await mock.module("@/components/agent-work/conversation/agent-work-slot", () => ({
  AgentWorkMood: ({ children }: { children: (mood: null) => React.ReactNode }) => children(null),
  AgentWorkBadge: () => null,
  AgentWorkStatus: () => null,
  AgentWorkSlot: () => null,
}));
await mock.module("@/components/messaging/people/person-card", () => ({
  PersonCardProvider: ({ children }: { children: React.ReactNode }) => children,
  PersonCardTarget: ({ children }: { children: React.ReactNode }) => children,
  PersonHoverCard: ({ children }: { children: React.ReactNode }) => children,
}));
await mock.module("@/components/messaging/people/person-card-context", () => ({
  useHasPersonCard: () => false,
}));
await mock.module("@/components/context/references/referenced-message-body", () => ({
  ReferencedMessageBody: ({ body }: { body: string }) => <p>{body}</p>,
}));

const Providers = await appProviders();
const { MessageItem } = await import("./message-item");
const message: Message = {
  id: "message",
  conversationId: "conversation",
  body: "A thread",
  authorName: "Alice",
  authorActorEntityId: "alice",
  authorType: "human",
  authorExternal: false,
  authorImage: null,
  authorAvatar: null,
  createdAt: "2026-12-10T09:00:00Z",
  editedAt: null,
  deletedAt: null,
  settledAt: null,
  settledByName: null,
  threadId: null,
  replyCount: 2,
  hasLiveReplies: true,
  reactions: [],
  attachments: [],
  canModify: true,
  originTurnId: null,
};
const context = { loading: false, error: null, onRetry: () => {} };

test.each([false, true])(
  "settling an open message removes its actions and leaves only viewing and reopening (touch: %s)",
  (coarse) => {
    touch = coarse;
    const onThread = mock();
    const view = render(
      <Providers>
        <MessageItem message={message} context={context} onThread={onThread} />
      </Providers>,
    );
    expect(view.getByRole("button", { name: "Message toolbar" })).toBeTruthy();
    const settled = { ...message, settledAt: "2026-12-10T10:00:00Z" };
    view.rerender(
      <Providers>
        <MessageItem message={settled} context={context} onThread={onThread} />
      </Providers>,
    );
    expect(view.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "View thread",
      "Reopen",
    ]);
    fireEvent.click(view.getByRole("button", { name: "View thread" }));
    expect(onThread).toHaveBeenCalledWith(message.id);
    fireEvent.click(view.getByRole("button", { name: "Reopen" }));
    expect(settle).toHaveBeenCalledWith(false, expect.anything());
    view.rerender(
      <Providers>
        <MessageItem message={message} context={context} onThread={onThread} />
      </Providers>,
    );
    expect(view.getByRole("button", { name: "Message toolbar" })).toBeTruthy();
    expect(view.queryByRole("button", { name: "Reopen" })).toBeNull();
  },
);

test.each([false, true])(
  "deleted messages and replies in a closed thread have no action controls (touch: %s)",
  (coarse) => {
    touch = coarse;
    const onThread = mock();
    const view = render(
      <Providers>
        <MessageItem
          message={{ ...message, deletedAt: "2026-12-10T10:00:00Z" }}
          context={context}
          onThread={onThread}
        />
      </Providers>,
    );
    expect(view.queryAllByRole("button")).toHaveLength(0);
    view.rerender(
      <Providers>
        <MessageItem message={message} context={context} readOnly onThread={onThread} />
      </Providers>,
    );
    expect(view.queryAllByRole("button")).toHaveLength(0);
  },
);
