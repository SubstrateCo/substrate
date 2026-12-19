import "@/components/test-support";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";

import type { Message } from "@/api/messaging/requests";
import { messageThreadId } from "@/lib/messaging/message-navigation";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const requests: string[] = [];
const api = { ...(await import("@/api/context/message-targets")) };
await mock.module("@/api/context/message-targets", () => ({
  ...api,
  loadMessageTarget: async (org: string, conversation: string, id: string) => {
    requests.push(`${org}:${conversation}:${id}`);
    return { root: message(id), message: message(id) };
  },
}));
const { messageTargetOptions } = await import("../context/links");
const { messagesQueryOptions } = await import("./options");
const { queryKeys } = await import("../keys");
const { startHistoryPatch } = await import("./messages/history-patches");
const { useConversationTarget } = await import("./use-conversation-target");

const message = (id = "root"): Message => ({
  id,
  conversationId: "conversation",
  threadId: null,
  deletedAt: null,
  replyCount: 0,
  hasLiveReplies: false,
  body: "A visible root",
  authorName: "Alice",
  authorImage: null,
  authorAvatar: null,
  authorProvider: null,
  authorType: "human",
  authorExternal: false,
  authorActorEntityId: "alice",
  createdAt: "2026-12-10T09:00:00.000Z",
  editedAt: null,
  settledAt: null,
  settledByName: null,
  attachments: [],
  reactions: [],
  canModify: false,
  originTurnId: null,
});

afterEach(async () => {
  cleanup();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  requests.length = 0;
});

function setup({
  org = "org",
  conversation = "conversation",
  row = message(),
  stale = false,
  invalidated = false,
  active = true,
  fetching = false,
  patching = false,
  denied = false,
  auto = false,
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const options = {
    ...messagesQueryOptions(org, conversation),
    staleTime: stale ? 0 : Infinity,
    queryFn: async () => [row],
    refetchOnMount: false,
  };
  client.setQueryData(options.queryKey, [row]);
  const observer = new QueryObserver(client, options);
  const unsubscribe = active ? observer.subscribe(() => {}) : () => {};
  if (invalidated)
    void client.invalidateQueries({ queryKey: options.queryKey, refetchType: "none" });
  if (fetching)
    client
      .getQueryCache()
      .find({ queryKey: options.queryKey })!
      .setState({ fetchStatus: "fetching" });
  const finishPatch = patching
    ? startHistoryPatch([client.getQueryCache().find({ queryKey: options.queryKey })!])
    : () => {};
  if (denied)
    client
      .getQueryCache()
      .build(client, messageTargetOptions("org", "conversation", "root"))
      .setState({ status: "error", error: new Error("Access denied") });
  function Probe() {
    const target = useConversationTarget("org", "conversation", "root");
    const thread = auto ? messageThreadId("root", "auto", target.data) : undefined;
    return (
      <p>
        {target.data
          ? `${target.data.root.id}:${target.data.root.replyCount}${auto ? `:${thread ?? "closed"}` : ""}`
          : "pending"}
      </p>
    );
  }
  const view = render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
  return {
    client,
    view,
    options,
    unobserve: unsubscribe,
    disable() {
      observer.setOptions({ ...options, enabled: false });
    },
    close() {
      view.unmount();
      unsubscribe();
      observer.destroy();
      finishPatch();
      client.clear();
    },
  };
}

test("a conversation without a message link needs no workspace-wide cache subscription", () => {
  const client = new QueryClient();
  const subscriptions = spyOn(client.getQueryCache(), "subscribe");
  function Probe() {
    const target = useConversationTarget("org", "conversation");
    return target.data ? "found" : "none";
  }
  const view = render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
  try {
    expect(view.container.textContent).toBe("none");
    expect(requests).toEqual([]);
    expect(subscriptions).not.toHaveBeenCalled();
  } finally {
    subscriptions.mockRestore();
    view.unmount();
    client.clear();
  }
});

test("visible-root budget reuses a fresh authorized root, including an empty thread", async () => {
  const s = setup();
  try {
    await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
    expect(requests).toEqual([]);
    expect(
      s.client.getQueryData(messageTargetOptions("org", "conversation", "root").queryKey),
    ).toBeUndefined();
  } finally {
    s.close();
  }
});

for (const [name, options] of [
  ["stale", { stale: true }],
  ["invalidated", { invalidated: true }],
  ["inactive", { active: false }],
  ["fetching", { fetching: true }],
  ["pending fast patch", { patching: true }],
  ["previous target denial", { denied: true }],
  ["missing", { row: message("missing") }],
  ["other organization", { org: "other" }],
  ["other conversation", { conversation: "other" }],
  ["reply", { row: { ...message(), threadId: "parent" } }],
  ["deleted", { row: { ...message(), deletedAt: "2026-12-10T00:00:00Z" } }],
  ["moved", { row: { ...message(), conversationId: "moved" } }],
] as const) {
  test(`visible-root budget falls back to target lookup for ${name} history`, async () => {
    const s = setup(options);
    try {
      await waitFor(() => expect(requests).toEqual(["org:conversation:root"]));
      await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
    } finally {
      s.close();
    }
  });
}

test("visible-root budget preserves auto navigation for empty and populated threads", async () => {
  for (const replyCount of [0, 2]) {
    const s = setup({ row: { ...message(), replyCount }, auto: true });
    try {
      await waitFor(() =>
        expect(s.view.container.textContent).toBe(
          `root:${replyCount}:${replyCount ? "root" : "closed"}`,
        ),
      );
      expect(requests).toEqual([]);
    } finally {
      s.close();
    }
  }
});

test("updating a visible root on the latest page needs no cache enumeration", () => {
  const s = setup();
  const scans = spyOn(s.client.getQueryCache(), "findAll");
  try {
    act(() => {
      s.client.setQueryData(s.options.queryKey, [{ ...message(), replyCount: 5 }]);
    });
    expect(s.view.container.textContent).toBe("root:5");
    expect(requests).toEqual([]);
    expect(scans).not.toHaveBeenCalled();
  } finally {
    scans.mockRestore();
    s.close();
  }
});

test("visible-root budget stops reusing a root when its history is invalidated", async () => {
  const s = setup();
  try {
    await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
    expect(requests).toEqual([]);
    act(() => {
      void s.client.invalidateQueries({ queryKey: s.options.queryKey, refetchType: "none" });
    });
    await waitFor(() => expect(requests).toEqual(["org:conversation:root"]));
  } finally {
    s.close();
  }
});

test("visible-root budget performs zero history scans for unrelated cache writes", async () => {
  const s = setup();
  const scans = spyOn(s.client.getQueryCache(), "findAll");
  try {
    await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    scans.mockClear();
    act(() => {
      s.client.setQueryData(["unrelated"], "changed");
      s.client.setQueryData(messagesQueryOptions("other", "conversation").queryKey, [message()]);
      s.client.setQueryData(messagesQueryOptions("org", "other").queryKey, [message()]);
      s.client.setQueryData(messagesQueryOptions("org", "conversation", "thread").queryKey, [
        message(),
      ]);
      s.client.setQueryData(messageTargetOptions("org", "conversation", "other").queryKey, {
        root: message("other"),
        message: message("other"),
      });
      s.client.setQueryData(queryKeys.discussionPreview("org", "conversation"), [message()]);
    });
    expect(scans).toHaveBeenCalledTimes(0);
    expect(requests).toEqual([]);
    expect(s.view.container.textContent).toBe("root:0");
  } finally {
    scans.mockRestore();
    s.close();
  }
});

for (const change of ["disabled", "removed", "unobserved"] as const) {
  test(`visible-root budget restores authoritative lookup when history is ${change}`, async () => {
    const s = setup();
    try {
      await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
      expect(requests).toEqual([]);
      act(() => {
        if (change === "disabled") s.disable();
        else if (change === "removed")
          s.client.removeQueries({ queryKey: s.options.queryKey, exact: true });
        else s.unobserve();
      });
      await waitFor(() => expect(requests).toEqual(["org:conversation:root"]));
      await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
    } finally {
      s.close();
    }
  });
}

test("visible-root budget restores authoritative lookup when the target cache reports an error", async () => {
  const s = setup();
  try {
    await waitFor(() => expect(s.view.container.textContent).toBe("root:0"));
    expect(requests).toEqual([]);
    act(() => {
      s.client
        .getQueryCache()
        .find({
          queryKey: messageTargetOptions("org", "conversation", "root").queryKey,
          exact: true,
        })!
        .setState({ status: "error", error: new Error("Access denied") });
    });
    await waitFor(() => expect(requests).toEqual(["org:conversation:root"]));
  } finally {
    s.close();
  }
});
