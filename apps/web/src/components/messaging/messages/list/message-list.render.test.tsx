import type { Message } from "@/api/messaging/requests";
import { appProviders, isCompiled, renderCounter } from "@/components/test-support";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const rows = renderCounter();
// Each list row renders one MessageItem per render; the stand-in counts them by message.
await mock.module("../item/message-item", () => ({
  MessageItem: ({
    message,
    arriving = false,
    activeThread = false,
  }: {
    message: Message;
    arriving?: boolean;
    activeThread?: boolean;
  }) => {
    rows.hit(message.id);
    return (
      <article data-arriving={arriving} data-active-thread={activeThread}>
        {message.body}
      </article>
    );
  },
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useSearch: ({ select }: { select?: (search: { messageId?: string }) => string | undefined }) =>
    select?.({}),
}));
const links = { ...(await import("@/queries/context/links")) };
await mock.module("@/queries/context/links", () => ({
  ...links,
  messagePageOptions: (organizationId: string, conversationId: string, ids: string[]) => ({
    queryKey: ["message-page", organizationId, conversationId, ids],
    // The server returns one row per message, with empty lists when it has no context.
    queryFn: async () =>
      ids.map((messageId) => ({ messageId, messaging: [], links: [], people: [], agents: [] })),
  }),
}));
const Providers = await appProviders();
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
}: {
  messages: Message[];
  conversationId?: string;
  positionReady?: boolean;
  olderPage?: boolean;
  activeThreadId?: string;
}) {
  return (
    <Providers>
      <MessageList
        messages={messages}
        conversationId={conversationId}
        positionReady={positionReady}
        olderPage={olderPage}
        activeThreadId={activeThreadId}
      />
    </Providers>
  );
}

test("the message list is the compiled production component", () => {
  expect(isCompiled(MessageList)).toBe(true);
});

const arriving = (view: ReturnType<typeof render>, body: string) =>
  view.getByText(body).getAttribute("data-arriving") === "true";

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
  const view = render(<List messages={history} />);
  await waitFor(() => expect(rows.counts().m0).toBe(2));
  rows.reset();
  act(() => view.rerender(<List messages={[...history, message(100)]} />));
  // The new row mounts while its context loads, then renders once more with it.
  await waitFor(() => expect(rows.counts()).toEqual({ m100: 2 }));
  expect(view.getByText("Message 100")).toBeDefined();
  view.unmount();
});
