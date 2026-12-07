import type { Message } from "@/api/messaging/requests";
import { appProviders, isCompiled, renderCounter } from "@/components/test-support";
import { act, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const rows = renderCounter();
// Each list row renders one MessageItem per render; the stand-in counts them by message.
await mock.module("../item/message-item", () => ({
  MessageItem: ({ message }: { message: Message }) => {
    rows.hit(message.id);
    return <article>{message.body}</article>;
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

/** Lets the context-page query load and the list render with its result. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

function List({ messages }: { messages: Message[] }) {
  return (
    <Providers>
      <MessageList messages={messages} conversationId="conversation" />
    </Providers>
  );
}

test("the message list is the compiled production component", () => {
  expect(isCompiled(MessageList)).toBe(true);
});

test("a new message in a history of 100 renders only its own row, not the other 100", async () => {
  const view = render(<List messages={history} />);
  await settle();
  rows.reset();
  act(() => view.rerender(<List messages={[...history, message(100)]} />));
  await settle();
  // The new row mounts while its context loads, then renders once more with it.
  expect(rows.counts()).toEqual({ m100: 2 });
  expect(view.getByText("Message 100")).toBeDefined();
  view.unmount();
});
