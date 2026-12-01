import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { sendMessageMutationOptions } from "./messages";
import { expect, mock, test } from "bun:test";

test.each(["throw", "reject"] as const)(
  "a post-send cache error does not fail a confirmed delivery (%s)",
  async (failure) => {
    const client = new QueryClient();
    const onSent = mock(() => {});
    const refreshError = new Error("Cache refresh failed");
    client.invalidateQueries = () => {
      if (failure === "throw") throw refreshError;
      return Promise.reject(refreshError);
    };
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
    } finally {
      client.clear();
    }
  },
);

test("a pending cache refresh does not block completion of a confirmed send", async () => {
  const client = new QueryClient();
  const refresh = Promise.withResolvers<void>();
  client.invalidateQueries = () => refresh.promise;
  const onSent = mock(() => {});
  const mutation = new MutationObserver(client, {
    ...sendMessageMutationOptions(client, "org", "conversation", undefined, onSent),
    mutationFn: async (_input: { body: string }) => ({ id: "sent-message" }),
  });
  try {
    expect(await mutation.mutate({ body: "Hello" })).toEqual({ id: "sent-message" });
    expect(mutation.getCurrentResult().status).toBe("success");
    expect(onSent).toHaveBeenCalledTimes(1);
  } finally {
    refresh.resolve();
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
    expect(await mutation.mutate({ body: "Hello" }).catch((error: Error) => error)).toBe(
      sendError,
    );
    expect(mutation.getCurrentResult().status).toBe("error");
    expect(onSent).not.toHaveBeenCalled();
  } finally {
    client.clear();
  }
});
