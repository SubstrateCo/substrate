import "@/components/test-support";
import type { ReactNode } from "react";

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const reads = { preview: 0, history: 0 };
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
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
await mock.module("@/components/context/discussions/record-follow-action", () => ({
  RecordFollowAction: () => null,
}));
await mock.module("@/components/links/conversation-links", () => ({
  ConversationLinks: () => null,
}));
await mock.module("@/components/messaging/messages/discussion-preview", () => ({
  DiscussionPreview: ({ messages }: { messages: { id: string }[] }) => (
    <span>{messages.map((message) => message.id).join(",")}</span>
  ),
}));
const links = { ...(await import("@/api/context/links")) };
await mock.module("@/api/context/links", () => ({
  ...links,
  getRecordDiscussion: async () => ({ conversationId: "conversation" }),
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

afterEach(() => {
  cleanup();
  reads.preview = 0;
  reads.history = 0;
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
