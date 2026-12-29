import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const createConversation = mock(async () => ({ id: "conversation" }));
let pendingSend = Promise.withResolvers<{ id: string }>();
const sendMessage = mock(() => pendingSend.promise);
await mock.module("@/api/messaging/requests", () => ({
  createConversation,
  sendMessage,
}));
const { useSendTestMessage } = await import("./test-message");
const { useSendingMessage } = await import("@/queries/messaging/messages/messages");
const { queryKeys } = await import("@/queries/keys");
const { testMessageCopy } = await import("@/lib/external-assistants/connection-copy");

test.each(["success", "error"])(
  "the checklist send is visible to the composer while pending and clears on %s",
  async (outcome) => {
    pendingSend = Promise.withResolvers<{ id: string }>();
    createConversation.mockClear();
    sendMessage.mockClear();
    const client = new QueryClient();
    const previewKey = queryKeys.discussionPreview("org", "conversation");
    client.setQueryData(previewKey, []);
    const view = renderHook(
      () => ({
        testMessage: useSendTestMessage("org"),
        sending: useSendingMessage("org", "conversation"),
        otherConversation: useSendingMessage("org", "other"),
        otherOrganization: useSendingMessage("other", "conversation"),
        thread: useSendingMessage("org", "conversation", "thread"),
      }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    try {
      let result!: Promise<{ conversationId: string } | Error>;
      act(() => {
        result = view.result.current.testMessage.mutateAsync("assistant").catch((error) => error);
      });
      await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(view.result.current.sending).toBe(true));
      expect(view.result.current.otherConversation).toBe(false);
      expect(view.result.current.otherOrganization).toBe(false);
      expect(view.result.current.thread).toBe(false);
      expect(createConversation).toHaveBeenCalledWith({
        data: {
          agentIds: ["assistant"],
          organizationId: "org",
          kind: "agent_dm",
          private: true,
        },
      });
      expect(sendMessage).toHaveBeenCalledWith({
        data: {
          organizationId: "org",
          conversationId: "conversation",
          threadId: undefined,
          body: testMessageCopy.body,
          attachmentFileIds: [],
          replyToMessageId: undefined,
          requestId: expect.any(String),
        },
      });
      const error = new Error("Send failed");
      await act(async () => {
        if (outcome === "success") pendingSend.resolve({ id: "message" });
        else pendingSend.reject(error);
        const settled = await result;
        if (outcome === "success") expect(settled).toEqual({ conversationId: "conversation" });
        else expect(settled).toBe(error);
      });
      await waitFor(() => expect(view.result.current.sending).toBe(false));
      expect(client.getQueryState(previewKey)?.isInvalidated).toBe(outcome === "success");
    } finally {
      view.unmount();
      client.clear();
    }
  },
);
