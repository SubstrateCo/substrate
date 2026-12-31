import type { ComponentProps } from "react";

import type { Message } from "@/api/messaging/requests";
import type { AgentWorkRenderer } from "@/components/agent-work/conversation/agent-work-context";
import { ReplyTarget } from "@/components/messaging/threads/reply-target";
import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const avatarMoods = new Map<string, string | undefined>();
afterEach(() => {
  cleanup();
  touch = false;
  settle.mockClear();
  avatarMoods.clear();
});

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
const actorAvatarModule = { ...(await import("@/components/people/actor-avatar")) };
await mock.module("@/components/people/actor-avatar", () => ({
  ...actorAvatarModule,
  ActorAvatar: (props: ComponentProps<typeof actorAvatarModule.ActorAvatar>) => {
    if (props.actor?.name) avatarMoods.set(props.actor.name, props.mood);
    return <actorAvatarModule.ActorAvatar {...props} />;
  },
}));
await mock.module("@/components/messaging/people/person-card", () => ({
  PersonCardTarget: ({ children }: { children: React.ReactNode }) => children,
}));
await mock.module("@/components/references/referenced-message-body", () => ({
  ReferencedMessageBody: ({ body }: { body: string }) => <p>{body}</p>,
}));

const Providers = await appProviders({ scope: { organizationId: "org", userId: "user" } });
const { AgentWorkContext } =
  await import("@/components/agent-work/conversation/agent-work-context");
const { createAgentWorkStore } =
  await import("@/components/agent-work/conversation/agent-work-store");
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
    expect(settle).toHaveBeenCalledTimes(1);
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

test("swiping a message neither selects a reply target nor opens a thread", () => {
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
  view.rerender(content(null));
  swipeMessage(view.getByRole("article"));
  expect(reply).not.toHaveBeenCalled();
  expect(thread).not.toHaveBeenCalled();
  expect(view.getByRole("button", { name: "Open message actions" })).toBeTruthy();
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

test("human messages skip agent mood and badge subscriptions while agent messages react to updates", () => {
  const makeRenderer = (
    mood: "working" | null,
    badge: "working" | null,
    statusText?: string,
  ): AgentWorkRenderer => {
    const renderer: AgentWorkRenderer = {
      forMessages: () => renderer,
      work: () => null,
      status: () => (statusText ? <span>{statusText}</span> : null),
      pendingKey: "",
      view: () => ({ mood, badge, status: statusText ? [statusText] : [], work: [] }),
    };
    return renderer;
  };
  const store = createAgentWorkStore(makeRenderer(null, null));
  const subscribe = spyOn(store, "subscribe");

  const humanView = render(
    <Providers>
      <AgentWorkContext.Provider value={store}>
        <MessageItem message={message} context={context} threadRoot />
      </AgentWorkContext.Provider>
    </Providers>,
  );
  // Thread roots omit AgentWorkSlot; human rows mount no mood, badge, or status slots.
  expect(subscribe).toHaveBeenCalledTimes(0);

  humanView.rerender(
    <Providers>
      <AgentWorkContext.Provider value={store}>
        <MessageItem message={message} context={context} />
      </AgentWorkContext.Provider>
    </Providers>,
  );
  // Non-root human rows subscribe only to AgentWorkSlot, never mood or badge.
  expect(subscribe).toHaveBeenCalledTimes(1);
  humanView.unmount();

  subscribe.mockClear();
  const agentMessage: Message = {
    ...message,
    id: "agent-message",
    authorName: "Coder",
    authorActorEntityId: "coder",
    authorType: "agent",
  };
  const agentView = render(
    <Providers>
      <AgentWorkContext.Provider value={store}>
        <MessageItem message={agentMessage} context={context} threadRoot />
      </AgentWorkContext.Provider>
    </Providers>,
  );
  try {
    expect(subscribe).toHaveBeenCalledTimes(3);
    expect(agentView.queryByRole("img", { name: "Agent is working" })).toBeNull();
    expect(avatarMoods.get("Coder")).toBeUndefined();

    act(() => store.set(makeRenderer("working", "working", "Working now")));
    expect(agentView.getByRole("img", { name: "Agent is working" })).toBeTruthy();
    expect(agentView.getByText("Working now")).toBeTruthy();
    expect(avatarMoods.get("Coder")).toBe("working");
  } finally {
    agentView.unmount();
    subscribe.mockRestore();
  }
});
