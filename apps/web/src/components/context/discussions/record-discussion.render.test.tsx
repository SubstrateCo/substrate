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
await mock.module("@/components/messaging/messages/discussion-preview", () => ({
  DiscussionPreview: ({ messages, add }: { messages: { id: string }[]; add?: ReactNode }) => (
    <>
      <span>{messages.map((message) => message.id).join(",")}</span>
      {add}
    </>
  ),
}));
const links = { ...(await import("@/api/context/links")) };
await mock.module("@/api/context/links", () => ({
  ...links,
  getRecordDiscussion: async () => ({ conversationId }),
  openRecordDiscussion: create,
}));
const messaging = { ...(await import("@/api/messaging/requests")) };
await mock.module("@/api/messaging/requests", () => ({
  ...messaging,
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
const { messageLink } = await import("@/lib/navigation/record-links");

afterEach(() => {
  cleanup();
  reads.preview = 0;
  reads.history = 0;
  conversationId = "conversation";
  navigate.mockClear();
  create.mockClear();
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
