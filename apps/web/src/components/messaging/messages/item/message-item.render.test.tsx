import type { Message } from "@/api/messaging/requests";
import { ReplyTarget } from "@/components/messaging/threads/reply-target";
import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

afterEach(() => {
  cleanup();
  touch = false;
});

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
const media = { ...(await import("@/hooks/media/use-media-query")) };
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useCoarsePointer: () => touch,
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
await mock.module("@/components/references/referenced-message-body", () => ({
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
  authorProvider: null,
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

test("a linked highlight scrolls into view only on selection and never for a thread root", () => {
  const scroll = spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  const content = (highlighted: boolean, threadRoot = false) => (
    <Providers>
      <MessageItem
        message={message}
        context={context}
        highlighted={highlighted}
        threadRoot={threadRoot}
      />
    </Providers>
  );
  const view = render(content(false));
  try {
    expect(scroll).not.toHaveBeenCalled();
    view.rerender(content(true));
    const target = view.getByLabelText("Linked message");
    expect(target.tabIndex).toBe(-1);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    view.rerender(content(true));
    expect(scroll).toHaveBeenCalledTimes(1);
    view.rerender(content(false));
    expect(view.queryByLabelText("Linked message")).toBeNull();
    view.rerender(content(true, true));
    expect(view.queryByLabelText("Linked message")).toBeNull();
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    scroll.mockRestore();
  }
});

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

function swipeMessage(row: Element) {
  for (const [type, clientX] of [
    ["pointerdown", 80],
    ["pointermove", 170],
    ["pointerup", 170],
  ] as const) {
    fireEvent(
      row,
      new PointerEvent(type, {
        bubbles: true,
        pointerType: "touch",
        isPrimary: true,
        pointerId: 1,
        clientX,
        clientY: 100,
      }),
    );
  }
}

test("touch swipe uses the existing reply target, or opens the message thread", () => {
  touch = true;
  const reply = mock();
  const thread = mock();
  const content = (target: ((id: string) => void) | null) => (
    <Providers>
      <ReplyTarget value={target}>
        <MessageItem message={message} context={context} onThread={thread} />
      </ReplyTarget>
    </Providers>
  );
  const view = render(content(reply));
  swipeMessage(view.getByRole("article"));
  expect(reply).toHaveBeenCalledWith(message.id);
  expect(thread).not.toHaveBeenCalled();
  view.rerender(content(null));
  swipeMessage(view.getByRole("article"));
  expect(thread).toHaveBeenCalledWith(message.id);
  expect(view.getByRole("button", { name: "Open message actions" })).toBeTruthy();
});

test("touch swipe does not reply to read-only, settled, or deleted messages", () => {
  touch = true;
  const thread = mock();
  const content = (next: Message, canPost = true) => (
    <Providers>
      <MessageItem message={next} context={context} onThread={thread} canPost={canPost} />
    </Providers>
  );
  const view = render(content(message, false));
  swipeMessage(view.getByRole("article"));
  view.rerender(content({ ...message, settledAt: "2026-12-10T10:00:00Z" }));
  swipeMessage(view.getByRole("article"));
  view.rerender(content({ ...message, deletedAt: "2026-12-10T10:00:00Z" }));
  swipeMessage(view.getByRole("article"));
  expect(view.queryByRole("button", { name: "Open message actions" })).toBeNull();
  expect(thread).not.toHaveBeenCalled();
});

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
