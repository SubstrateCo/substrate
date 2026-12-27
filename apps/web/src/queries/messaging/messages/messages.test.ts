import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { sendMessageMutationOptions } from "./messages";
import { expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";

function activePreview(client: QueryClient) {
  return new QueryObserver(client, {
    queryKey: queryKeys.discussionPreview("org", "conversation"),
    initialData: [],
    staleTime: Infinity,
    queryFn: async () => [],
  }).subscribe(() => {});
}

test.each(["throw", "reject"] as const)(
  "a post-send cache error does not fail a confirmed delivery (%s)",
  async (failure) => {
    const client = new QueryClient();
    const stop = activePreview(client);
    const warning = spyOn(toast, "error").mockImplementation(() => "");
    const onSent = mock(() => {});
    const refreshError = new Error("Cache refresh failed");
    const invalidate = mock(() => {
      if (failure === "throw") throw refreshError;
      return Promise.reject(refreshError);
    });
    client.invalidateQueries = invalidate;
    const sent = { id: "sent-message" };
    const mutation = new MutationObserver(client, {
      ...sendMessageMutationOptions(client, "org", "conversation", undefined, onSent),
      mutationFn: async (_input: { body: string }) => sent,
    });
    try {
      expect(await mutation.mutate({ body: "Hello" })).toEqual(sent);
      expect(mutation.getCurrentResult().status).toBe("success");
      expect(mutation.getCurrentResult().error).toBeNull();
      expect(onSent).toHaveBeenCalledTimes(1);
      expect(invalidate).toHaveBeenCalledTimes(1);
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      expect(warning).toHaveBeenCalledTimes(1);
      expect(warning).toHaveBeenCalledWith(
        "Message sent, but some content couldn’t refresh. Reload to update it.",
      );
    } finally {
      warning.mockRestore();
      stop();
      client.clear();
    }
  },
);

test("a pending cache refresh does not block completion of a confirmed send", async () => {
  const client = new QueryClient();
  const stop = activePreview(client);
  const warning = spyOn(toast, "error").mockImplementation(() => "");
  const refresh = Promise.withResolvers<void>();
  const invalidate = mock(() => refresh.promise);
  client.invalidateQueries = invalidate;
  const onSent = mock(() => {});
  const mutation = new MutationObserver(client, {
    ...sendMessageMutationOptions(client, "org", "conversation", undefined, onSent),
    mutationFn: async (_input: { body: string }) => ({ id: "sent-message" }),
  });
  try {
    expect(await mutation.mutate({ body: "Hello" })).toEqual({ id: "sent-message" });
    expect(mutation.getCurrentResult().status).toBe("success");
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(warning).not.toHaveBeenCalled();
  } finally {
    refresh.resolve();
    warning.mockRestore();
    stop();
    client.clear();
  }
});

test("a failed delivery stays failed and does not clear attachments", async () => {
  const client = new QueryClient();
  const onSent = mock(() => {});
  const sendError = new Error("Send failed");
  const mutation = new MutationObserver(client, {
    ...sendMessageMutationOptions(client, "org", "conversation", undefined, onSent),
    mutationFn: async (_input: { body: string }) => {
      throw sendError;
    },
  });
  try {
    expect(await mutation.mutate({ body: "Hello" }).catch((error: Error) => error)).toBe(sendError);
    expect(mutation.getCurrentResult().status).toBe("error");
    expect(onSent).not.toHaveBeenCalled();
  } finally {
    client.clear();
  }
});
