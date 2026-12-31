import type { ComponentProps } from "react";

import type { Message } from "@/api/messaging/requests";
import type { MessageContextState } from "@/components/references/use-message-references";
import { appProviders, renderCounter } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const { preferences } = await import("@/lib/device-preferences");
const { useQuickReactions, setQuickReactions } =
  await import("../../composer/emoji/quick-reactions");

const rows = renderCounter();
const runAvatars = renderCounter();
const contexts = new Map<string, MessageContextState>();
const avatarStackModule = { ...(await import("@/components/people/actor-avatar-stack")) };
await mock.module("@/components/people/actor-avatar-stack", () => ({
  ...avatarStackModule,
  ActorAvatarStack: (props: ComponentProps<typeof avatarStackModule.ActorAvatarStack>) => {
    runAvatars.hit(props.actors[0]?.key ?? "empty");
    return <avatarStackModule.ActorAvatarStack {...props} />;
  },
}));
// Each list row renders one MessageItem per render; the stand-in counts them by message.
await mock.module("../item/message-item", () => ({
  MessageItem: ({
    message,
    arriving = false,
    activeThread = false,
    highlighted = false,
    context,
  }: {
    message: Message;
    arriving?: boolean;
    activeThread?: boolean;
    highlighted?: boolean;
    context: MessageContextState;
  }) => {
    rows.hit(message.id);
    contexts.set(message.id, context);
    const reactions = useQuickReactions();
    return (
      <article
        data-arriving={arriving}
        data-active-thread={activeThread}
        data-highlighted={highlighted}
        data-first={reactions[0]?.emoji}
      >
        {message.body}
      </article>
    );
  },
}));
const links = { ...(await import("@/queries/context/links")) };
let contextGate: Promise<void> | undefined;
const contextRequests: string[][] = [];
await mock.module("@/queries/context/links", () => ({
  ...links,
  messagePageOptions: (organizationId: string, conversationId: string, ids: string[]) =>
    links.messagePageOptions(organizationId, conversationId, ids, async ({ data }) => {
      contextRequests.push(data.messageIds);
      await contextGate;
      return data.messageIds.map((messageId) => ({
        messageId,
        messaging: [],
        links: [],
        people: [],
        agents: [],
      }));
    }),
}));
const Providers = await appProviders({ scope: { organizationId: "org", userId: "viewer" } });
const { MessageList } = await import("./message-list");

const message = (index: number): Message => ({
  id: `m${index}`,
  body: `Message ${index}`,
  authorName: index % 2 ? "Alice" : "Bob",
  authorActorEntityId: index % 2 ? "alice" : "bob",
  authorType: "human",
  authorExternal: false,
  createdAt: new Date(2026, 11, 7, 9, index).toISOString(),
  threadId: null,
  replyCount: 0,
  hasLiveReplies: false,
  reactions: [],
  authorImage: null,
  authorAvatar: null,
  authorProvider: null,
  editedAt: null,
  deletedAt: null,
  settledAt: null,
  conversationId: "conversation",
  settledByName: null,
  attachments: [],
  canModify: false,
  originTurnId: null,
});
const history = Array.from({ length: 100 }, (_, index) => message(index));

function List({
  messages,
  conversationId = "conversation",
  positionReady = true,
  olderPage = false,
  activeThreadId,
  linkedMessageId,
  highlightedMessageId,
  firstUnreadMessageId,
}: {
  messages: Message[];
  conversationId?: string;
  positionReady?: boolean;
  olderPage?: boolean;
  activeThreadId?: string;
  linkedMessageId?: string;
  highlightedMessageId?: string;
  firstUnreadMessageId?: string;
}) {
  return (
    <Providers>
      <MessageList
        messages={messages}
        conversationId={conversationId}
        positionReady={positionReady}
        olderPage={olderPage}
        activeThreadId={activeThreadId}
        linkedMessageId={linkedMessageId}
        highlightedMessageId={highlightedMessageId}
        firstUnreadMessageId={firstUnreadMessageId}
      />
    </Providers>
  );
}

test("the unread divider replaces the day divider at the same message boundary", () => {
  const today = { ...message(0), createdAt: new Date().toISOString() };
  const view = render(<List messages={[today]} firstUnreadMessageId={today.id} />);
  try {
    expect(view.getAllByRole("separator").map((node) => node.getAttribute("aria-label"))).toEqual([
      "New messages",
    ]);

    view.rerender(<List messages={[today]} />);
    expect(view.getAllByRole("separator").map((node) => node.getAttribute("aria-label"))).toEqual([
      "Today",
    ]);

    const later = { ...message(1), createdAt: today.createdAt };
    view.rerender(<List messages={[today, later]} firstUnreadMessageId={later.id} />);
    expect(view.getAllByRole("separator").map((node) => node.getAttribute("aria-label"))).toEqual([
      "Today",
      "New messages",
    ]);
  } finally {
    view.unmount();
  }
});

test("an append respects scrolling away and back before the browser delivers scroll events", () => {
  const view = render(<List messages={history} />);
  try {
    const log = view.getByRole("log");
    let top = 0;
    Object.defineProperties(log, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => log.querySelectorAll("article").length * 20 },
      scrollTop: {
        get: () => top,
        set: (value: number) => {
          top = Math.min(value, log.scrollHeight - log.clientHeight);
        },
      },
    });
    fireEvent.scroll(log);
    log.scrollTop = 400;
    const appended = [...history, message(100)];
    view.rerender(<List messages={appended} />);
    expect(log.scrollTop).toBe(400);
    expect(view.getByRole("button", { name: "New messages" })).toBeTruthy();

    log.scrollTop = log.scrollHeight - log.clientHeight;
    view.rerender(<List messages={[...appended, message(101)]} />);
    expect(log.scrollTop).toBe(log.scrollHeight - log.clientHeight);
  } finally {
    view.unmount();
  }
});

test("finishing an older history page restores the anchor before measuring the ready view", () => {
  const view = render(<List messages={history.slice(20, 50)} />);
  try {
    const log = view.getByRole("log");
    Object.defineProperties(log, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => log.querySelectorAll("article").length * 20 },
    });
    log.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200);
    for (const row of log.querySelectorAll("article")) {
      row.getBoundingClientRect = () => {
        const top = [...log.querySelectorAll("article")].indexOf(row) * 20 - log.scrollTop;
        return new DOMRect(0, top, 300, 20);
      };
    }
    fireEvent.scroll(log);
    log.scrollTop = 0;
    fireEvent.scroll(log);
    view.rerender(<List messages={history.slice(0, 50)} positionReady={false} />);
    view.rerender(<List messages={history.slice(0, 50)} />);
    expect(log.scrollTop).toBe(400);
    expect(view.getByText("Message 20").getBoundingClientRect().top).toBe(0);
  } finally {
    view.unmount();
  }
});

test("100 message toolbars share one preference snapshot and follow shortcut changes", () => {
  setQuickReactions(["🔥"]);
  const reads = spyOn(preferences.quickReactions, "read");
  const view = render(<List messages={history} />);
  try {
    const count = reads.mock.calls.length;
    expect(view.container.querySelectorAll('[data-first="🔥"]')).toHaveLength(100);
    act(() => setQuickReactions(["🚀"]));
    expect(view.container.querySelectorAll('[data-first="🚀"]')).toHaveLength(100);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(3);
  } finally {
    view.unmount();
    reads.mockRestore();
    setQuickReactions(preferences.quickReactions.fallback);
  }
});

const arriving = (view: ReturnType<typeof render>, body: string) =>
  view.getByText(body).getAttribute("data-arriving") === "true";

test("deleted messages stay visible without sending their IDs for reference resolution", async () => {
  const deleted = { ...message(40), deletedAt: new Date().toISOString() };
  const live = message(41);
  contexts.clear();
  contextRequests.length = 0;
  const view = render(<List messages={[deleted]} />);
  try {
    expect(view.getByText(deleted.body)).toBeTruthy();
    act(() => view.rerender(<List messages={[deleted, live]} />));
    await waitFor(() => expect(contexts.get(live.id)?.data?.messageId).toBe(live.id));
    expect(contextRequests).toEqual([[live.id]]);
  } finally {
    view.unmount();
  }
});

test("switching threads reuses timestamp grouping for 100 unchanged messages", () => {
  let reads = 0;
  const messages = history.map((row) => ({
    ...row,
    get createdAt() {
      reads++;
      return row.createdAt;
    },
  }));
  const view = render(<List messages={messages} />);
  try {
    for (const row of messages.slice(0, 5)) {
      view.rerender(<List messages={messages} activeThreadId={row.id} />);
      expect(view.getByText(row.body).getAttribute("data-active-thread")).toBe("true");
    }
    // One grouping pass plus the visible day label on each render.
    expect(reads).toBeLessThanOrEqual(messages.length + 6);
  } finally {
    view.unmount();
  }
});

test("the active thread follows selection, clears on close, and keeps settled roots reachable", () => {
  const first = message(1);
  const second = { ...message(2), settledAt: new Date().toISOString() };
  const messages = [first, second];
  const view = render(<List messages={messages} activeThreadId={first.id} />);
  expect(view.getByText(first.body).getAttribute("data-active-thread")).toBe("true");
  act(() => view.rerender(<List messages={messages} activeThreadId={second.id} />));
  expect(view.getByText(first.body).getAttribute("data-active-thread")).toBe("false");
  expect(view.getByText(second.body).getAttribute("data-active-thread")).toBe("true");
  act(() => view.rerender(<List messages={messages} />));
  expect(view.getByText(first.body).getAttribute("data-active-thread")).toBe("false");
  expect(view.queryByText(second.body)).toBeNull();
  view.unmount();
});

test("linked target pinning is separate from highlighting and follows explicit selection", () => {
  const first = message(1);
  const second = message(2);
  const messages = [first, second];
  const view = render(<List messages={messages} linkedMessageId={first.id} />);
  try {
    expect(view.getByText(first.body).getAttribute("data-highlighted")).toBe("false");
    view.rerender(
      <List messages={messages} linkedMessageId={first.id} highlightedMessageId={first.id} />,
    );
    expect(view.getByText(first.body).getAttribute("data-highlighted")).toBe("true");
    expect(view.getByText(second.body).getAttribute("data-highlighted")).toBe("false");
    view.rerender(
      <List messages={messages} linkedMessageId={second.id} highlightedMessageId={second.id} />,
    );
    expect(view.getByText(first.body).getAttribute("data-highlighted")).toBe("false");
    expect(view.getByText(second.body).getAttribute("data-highlighted")).toBe("true");
    view.rerender(<List messages={messages} />);
    expect(view.getByText(second.body).getAttribute("data-highlighted")).toBe("false");
  } finally {
    view.unmount();
  }
});

test("only appended live IDs arrive, equally for humans and agents even with old timestamps", () => {
  const initial = message(1);
  const human = message(2);
  const agent = { ...message(3), authorType: "agent" as const };
  const view = render(<List messages={[initial]} />);
  expect(arriving(view, initial.body)).toBe(false);
  act(() => view.rerender(<List messages={[initial, human, agent]} />));
  expect(arriving(view, initial.body)).toBe(false);
  expect(arriving(view, human.body)).toBe(true);
  expect(arriving(view, agent.body)).toBe(true);
  view.unmount();
});

test("loading, the first ready page, and conversation changes do not arrive", () => {
  const first = {
    ...message(1),
    authorType: "agent" as const,
    createdAt: new Date().toISOString(),
  };
  const view = render(<List messages={[]} positionReady={false} />);
  act(() => view.rerender(<List messages={[first]} positionReady={false} />));
  expect(arriving(view, first.body)).toBe(false);
  act(() => view.rerender(<List messages={[first]} />));
  expect(arriving(view, first.body)).toBe(false);
  const second = message(2);
  act(() => view.rerender(<List messages={[first, second]} conversationId="other" />));
  expect(arriving(view, second.body)).toBe(false);
  view.unmount();
});

test("an already ready empty list can receive its first live message", () => {
  const view = render(<List messages={[]} />);
  const first = message(1);
  act(() => view.rerender(<List messages={[first]} />));
  expect(arriving(view, first.body)).toBe(true);
  view.unmount();
});

test("older and newer history pages and the return to latest do not arrive", () => {
  const first = message(1);
  const middle = message(2);
  const last = message(3);
  const view = render(<List messages={[middle]} />);
  act(() => view.rerender(<List messages={[first, middle]} />));
  expect(arriving(view, first.body)).toBe(false);
  act(() => view.rerender(<List messages={[first, middle]} olderPage />));
  act(() => view.rerender(<List messages={[first, middle, last]} olderPage />));
  expect(arriving(view, last.body)).toBe(false);
  const latest = message(4);
  act(() => view.rerender(<List messages={[first, middle, last, latest]} />));
  expect(arriving(view, latest.body)).toBe(false);
  const live = message(5);
  act(() => view.rerender(<List messages={[first, middle, last, latest, live]} />));
  expect(arriving(view, live.body)).toBe(true);
  view.unmount();
});

test("edits, repeated cache rows, and a replaced page do not replay an entrance", () => {
  const first = message(1);
  const second = message(2);
  const view = render(<List messages={[first]} />);
  act(() => view.rerender(<List messages={[first, second]} />));
  expect(arriving(view, second.body)).toBe(true);
  const edited = { ...second, body: "Edited", editedAt: new Date().toISOString() };
  act(() => view.rerender(<List messages={[first, edited]} />));
  expect(arriving(view, edited.body)).toBe(false);
  act(() => view.rerender(<List messages={[{ ...first }, { ...edited }]} />));
  expect(arriving(view, edited.body)).toBe(false);
  const replacement = message(3);
  act(() => view.rerender(<List messages={[replacement]} />));
  expect(arriving(view, replacement.body)).toBe(false);
  view.unmount();
});

test("a rolling latest page fades only the new tail, not inserted history", () => {
  const first = message(1);
  const tail = message(3);
  const view = render(<List messages={[first, tail]} />);
  const inserted = message(2);
  const appended = message(4);
  act(() => view.rerender(<List messages={[inserted, tail, appended]} />));
  expect(arriving(view, inserted.body)).toBe(false);
  expect(arriving(view, tail.body)).toBe(false);
  expect(arriving(view, appended.body)).toBe(true);
  view.unmount();
});

test("a new message in a history of 100 renders only its own row, not the other 100", async () => {
  rows.reset();
  const view = render(<List messages={history} />);
  await waitFor(() => expect(rows.counts().m0).toBe(2));
  rows.reset();
  act(() => view.rerender(<List messages={[...history, message(100)]} />));
  await waitFor(() => expect(rows.counts()).toEqual({ m100: 2 }));
  expect(view.getByText("Message 100")).toBeDefined();
  view.unmount();
});

test("a delayed context page keeps existing message context while only the new row waits", async () => {
  const first = message(501);
  const second = message(502);
  const view = render(<List messages={[first]} />);
  const gate = Promise.withResolvers<void>();
  try {
    await waitFor(() => expect(contexts.get(first.id)?.data?.messageId).toBe(first.id));
    const previous = contexts.get(first.id)!.data;
    contextGate = gate.promise;
    act(() => view.rerender(<List messages={[first, second]} />));
    await waitFor(() => expect(contexts.get(second.id)?.loading).toBe(true));
    expect(contexts.get(first.id)?.data).toBe(previous);
    expect(contexts.get(first.id)?.loading).toBe(false);
    expect(contexts.get(second.id)?.data).toBeUndefined();
    gate.resolve();
    await waitFor(() => expect(contexts.get(second.id)?.loading).toBe(false));
    expect(contexts.get(second.id)?.data?.messageId).toBe(second.id);
  } finally {
    gate.resolve();
    contextGate = undefined;
    view.unmount();
  }
});

test("deleted threads with only deleted replies collapse into one run", () => {
  const messages = [0, 5, 15, 3, 2].map((replyCount, index) => ({
    ...message(index),
    deletedAt: "2026-12-07T12:00:00Z",
    replyCount,
  }));
  const view = render(<List messages={messages} />);
  try {
    expect(view.getByRole("article", { name: "5 deleted messages" })).toBeTruthy();
    for (const message of messages) expect(view.queryByText(message.body)).toBeNull();
  } finally {
    view.unmount();
  }
});

for (const reason of ["live replies", "link", "active thread", "unread divider"] as const)
  test(`a deleted message needed for ${reason} cannot disappear into a collapsed run`, () => {
    const deleted = { deletedAt: "2026-12-07T12:00:00Z" };
    const first = { ...message(1), ...deleted };
    const target = {
      ...message(2),
      ...deleted,
      replyCount: 1,
      hasLiveReplies: reason === "live replies",
    };
    const last = { ...message(3), ...deleted };
    const view = render(
      <List
        messages={[first, target, last]}
        linkedMessageId={reason === "link" ? target.id : undefined}
        activeThreadId={reason === "active thread" ? target.id : undefined}
        firstUnreadMessageId={reason === "unread divider" ? target.id : undefined}
      />,
    );
    try {
      expect(view.getByText(target.body)).toBeTruthy();
      if (reason === "unread divider")
        expect(view.getByRole("separator", { name: "New messages" })).toBeTruthy();
    } finally {
      view.unmount();
    }
  });

test("a linked settled message stays reachable while adjacent settled messages remain folded", () => {
  const settledAt = "2026-12-07T12:00:00Z";
  const first = { ...message(1), settledAt };
  const target = { ...message(2), settledAt };
  const last = { ...message(3), settledAt };
  const view = render(<List messages={[first, target, last]} linkedMessageId={target.id} />);
  try {
    expect(view.getByText(target.body)).toBeTruthy();
    expect(view.queryByText(first.body)).toBeNull();
    expect(view.queryByText(last.body)).toBeNull();
  } finally {
    view.unmount();
  }
});

test("collapsed message runs skip re-rendering on scroll changes and tail appends until opened", async () => {
  const settledAt = "2026-12-07T12:00:00Z";
  const settled1 = { ...message(1), settledAt };
  const settled2 = { ...message(2), settledAt };
  const live1 = message(3);
  const live2 = message(4);
  runAvatars.reset();
  const view = render(<List messages={[settled1, settled2, live1]} />);
  try {
    await waitFor(() => expect(contexts.get(live1.id)?.data?.messageId).toBe(live1.id));
    expect(runAvatars.total()).toBeGreaterThan(0);
    runAvatars.reset();

    const log = view.getByRole("log");
    Object.defineProperties(log, {
      clientHeight: { value: 200 },
      scrollHeight: { value: 1000 },
      scrollTop: { value: 100, writable: true },
    });
    fireEvent.scroll(log);
    act(() => view.rerender(<List messages={[settled1, settled2, live1, live2]} />));
    await waitFor(() => expect(contexts.get(live2.id)?.data?.messageId).toBe(live2.id));
    expect(runAvatars.total()).toBe(0);

    fireEvent.click(view.getByRole("button", { name: "Show 2 settled threads" }));
    expect(view.getByText(settled1.body)).toBeTruthy();
    expect(view.getByText(settled2.body)).toBeTruthy();
  } finally {
    view.unmount();
  }
});
