import "@/components/test-support";
import type { ReactNode } from "react";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const reads = { preview: 0, history: 0 };
let conversationId: string | null = "conversation";
const navigate = mock();
const create = mock(async () => ({ conversationId: "created-conversation" }));
const stored = Array.from({ length: 60 }, (_, index) => ({
  id: `root-${index}`,
  body: `${index}`,
}));

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => navigate,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
await mock.module("@/components/context/discussions/record-follow-action", () => ({
  RecordFollowAction: () => null,
}));
await mock.module("@/components/links/conversation-links", () => ({
  ConversationLinks: () => null,
}));
await mock.module("@/components/context/references/referenced-message-body", () => ({
  ReferencedMessageBody: ({
    body,
    context,
  }: {
    body: string;
    context: { data?: { messageId: string } };
  }) => <span>{`${body}:${context.data?.messageId}`}</span>,
}));
await mock.module("@/components/messaging/messages/discussion-preview", () => ({
  DiscussionPreview: ({ messages, add }: { messages: { id: string }[]; add?: ReactNode }) => (
    <>
      <span>{messages.map((message) => message.id).join(",")}</span>
      {add}
    </>
  ),
}));
const links = { ...(await import("@/api/context/links")) };
const listConversations = mock(async () => [{ id: "group", kind: "group" }]);
await mock.module("@/api/context/links", () => ({
  ...links,
  getRelatedContext: async () => ({ messages: { items: [] } }),
  getRecordDiscussion: async () => ({ conversationId }),
  openRecordDiscussion: create,
}));
const messaging = { ...(await import("@/api/messaging/requests")) };
await mock.module("@/api/messaging/requests", () => ({
  ...messaging,
  listConversations,
  listMessagePreview: async () => {
    reads.preview++;
    return stored.slice(-5);
  },
  listMessages: async () => {
    reads.history++;
    return stored.slice(-50);
  },
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { relatedRecordsOptions } = await import("@/queries/records/related");
const { recordAttachmentsOptions } = await import("@/queries/files/attachments");
const { useRecordSectionsPending } = await import("@/queries/records/detail-readiness");
const { RecordDiscussion } = await import("./record-discussion");
const { WorkDiscussions } = await import("./work-discussions");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { relatedContextOptions, messagePageOptions } = await import("@/queries/context/links");
const { conversationsQueryOptions } = await import("@/queries/messaging/options");
const { messageLink } = await import("@/lib/navigation/record-links");

afterEach(() => {
  cleanup();
  reads.preview = 0;
  reads.history = 0;
  conversationId = "conversation";
  navigate.mockClear();
  create.mockClear();
  listConversations.mockClear();
});

const discussion = {
  messageId: "message",
  conversationId: "group",
  conversationName: null,
  purpose: "mention",
  createdAt: "2026-01-01T00:00:00Z",
  deletedAt: "2026-01-02T00:00:00Z",
  authorName: "Alex",
};

test("discussion rows resolve out-of-order context with at most two ID reads per message", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const ids = Array.from({ length: 30 }, (_, i) => `m${i}`);
  let reads = 0;
  client.setQueryData<unknown>(conversationsQueryOptions("org").queryKey, [
    { id: "group", kind: "group" },
  ]);
  client.setQueryData<unknown>(
    relatedContextOptions("org", "record").queryKey,
    ids.map((messageId) => ({
      ...discussion,
      messageId,
      deletedAt: null,
      body: `body-${messageId}`,
    })),
  );
  client.setQueryData<unknown>(
    messagePageOptions("org", "group", ids).queryKey,
    ids.toReversed().map((id) => ({
      get messageId() {
        reads++;
        return id;
      },
    })),
  );
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkDiscussions entityId="record" variant="page" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    for (const id of ids) expect(view.getByText(`body-${id}:${id}`)).toBeTruthy();
    expect(reads).toBeLessThanOrEqual(ids.length * 2);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("discussion labels scan the directory at most once across parent renders", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  let reads = 0;
  const directory = Array.from({ length: 100 }, (_, i) => ({
    get id() {
      reads++;
      return String(i);
    },
    kind: "group",
  }));
  const key = conversationsQueryOptions("org").queryKey;
  client.setQueryData<unknown>(key, directory);
  client.setQueryData<unknown>(
    relatedContextOptions("org", "record").queryKey,
    Array.from({ length: 10 }, (_, i) => ({
      ...discussion,
      messageId: String(i),
      conversationId: String(90 + i),
    })),
  );
  const panel = (label: string) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkDiscussions entityId="record" variant="page" label={label} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const view = render(panel("Related"));
  try {
    view.rerender(panel("Discussions"));
    expect(view.getAllByText("Group message")).toHaveLength(10);
    expect(reads).toBeLessThanOrEqual(directory.length);
    client.setQueryData<unknown>(key, [{ id: "99", kind: "group" }]);
    await waitFor(() => expect(view.getAllByText("Group message")).toHaveLength(1));
  } finally {
    view.unmount();
    client.clear();
  }
});

test("empty related discussions skip the conversation list until there is a row to label", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkDiscussions entityId="record" variant="page" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    await waitFor(() => expect(view.getByText("No discussions yet")).toBeTruthy());
    expect(listConversations).not.toHaveBeenCalled();
    const { queryKey } = relatedContextOptions("org", "record");
    client.setQueryData<unknown>(queryKey, [discussion]);
    await waitFor(() => expect(view.getByText("Group message")).toBeTruthy());
    expect(listConversations).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("starting a missing discussion waits for creation before navigating to the returned conversation", async () => {
  conversationId = null;
  const created = Promise.withResolvers<{ conversationId: string }>();
  create.mockImplementationOnce(() => created.promise);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <RecordDiscussion entityId="new-record" />
    </QueryClientProvider>,
  );
  try {
    const start = await waitFor(() => view.getByRole("link", { name: "Start discussion" }));
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith({
      data: { organizationId: "org", entityId: "new-record" },
    });
    expect(navigate).not.toHaveBeenCalled();
    conversationId = "created-conversation";
    created.resolve({ conversationId });
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(messageLink("org", "created-conversation")),
    );
  } finally {
    created.resolve({ conversationId: "created-conversation" });
    view.unmount();
    client.clear();
  }
});

test("record discussion and section readiness share one five-message preview and no full history read", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(relatedRecordsOptions("org", "record", "links").queryKey, {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  client.setQueryData(
    recordAttachmentsOptions({ organizationId: "org", entityId: "record" }).queryKey,
    [],
  );
  function Panel() {
    const pending = useRecordSectionsPending("org", "record", false, true, { discussion: true });
    return (
      <>
        <span>{pending ? "pending" : "ready"}</span>
        <RecordDiscussion entityId="record" />
      </>
    );
  }
  try {
    const view = render(
      <QueryClientProvider client={client}>
        <Panel />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(view.getByText("ready")).toBeTruthy());
    await waitFor(() =>
      expect(
        view.getByText(
          stored
            .slice(-5)
            .map((message) => message.id)
            .join(","),
        ),
      ).toBeTruthy(),
    );
    expect(reads).toEqual({ preview: 1, history: 0 });
  } finally {
    client.clear();
  }
});
