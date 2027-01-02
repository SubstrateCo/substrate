import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { createElement } from "react";

import { unreadCountsOptions, useOpeningUnread, type UnreadRows } from "./read-state";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost:3000/" });
const { cleanup, renderHook } = await import("@testing-library/react/pure");

type Channel = "a" | "b";
type Action = {
  op: "switch" | "open" | "close" | "reply" | "clear" | "clearOther" | "moveThread" | "moveReply";
};

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = unreadCountsOptions("org").queryKey;
  let channel: Channel = "a";
  let mobile: Channel = "a";
  let thread: string | undefined;
  const replies: Record<Channel, string[]> = { a: ["a", "a", "mobile"], b: ["b"] };
  const first: Record<Channel, string | null> = { a: "first-a", b: "first-b" };

  function publish() {
    const rows: UnreadRows = [];
    for (const id of ["a", "b"] as const) {
      const unreadCount = replies[id].length + Number(!!first[id]);
      if (unreadCount)
        rows.push({
          conversationId: id,
          unreadCount,
          firstUnreadMessageId: first[id],
          unreadReplyThreadIds: [...replies[id]],
          mentionCount: 0,
          badgeCount: 0,
        });
    }
    client.setQueryData(key, rows);
  }

  publish();
  const view = renderHook(() => useOpeningUnread("org", channel, thread), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client }, children),
  });
  let marker = first[channel];
  const totals = { a: 2, b: 1 };
  return {
    act({ op }: Action) {
      const other = channel === "a" ? "b" : "a";
      if (op === "switch") {
        channel = other;
        thread = undefined;
        marker = first[channel];
      } else if (op === "open") {
        thread = thread === channel ? "mobile" : channel;
      } else if (op === "close") {
        thread = undefined;
      } else if (op === "reply") {
        totals[channel]++;
        replies[channel].push(channel);
      } else if (op === "clear" || op === "clearOther") {
        const target = op === "clear" ? channel : other;
        replies[target] = [];
        first[target] = null;
      } else if (op === "moveThread") {
        const destination = mobile === "a" ? "b" : "a";
        replies[destination].push(...replies[mobile].filter((id) => id === "mobile"));
        replies[mobile] = replies[mobile].filter((id) => id !== "mobile");
        mobile = destination;
      } else {
        const index = replies[channel].indexOf(channel);
        if (index >= 0) {
          totals[channel]--;
          replies[channel][index] = "mobile";
        }
      }
      publish();
      view.rerender();
      return null;
    },
    observe() {
      const { ready, messageId, unreadReplies } = view.result.current;
      const counts = ["a", "b", "mobile"].map((id) => {
        const live = replies[channel].filter((root) => root === id).length;
        return { id, expected: id === thread ? 0 : live, actual: unreadReplies.get(id) ?? 0 };
      });
      return {
        ready,
        marker,
        messageId,
        counts,
        total: totals[channel],
        badge: unreadReplies.get(channel) ?? 0,
        hasThread: !!thread,
        canOpen: !thread || (thread === channel && mobile === channel),
        canMoveReply: mobile === channel && replies[channel].includes(channel),
        canMoveThread: thread !== "mobile",
      };
    },
    close() {
      cleanup();
      client.clear();
    },
  };
}

type App = ReturnType<typeof open>;
const pane = host({
  open,
  act: (app: App, action: Action) => app.act(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

export default test<Action, null, { pane: typeof pane }>({
  id: "opening-badges",
  hosts: { pane },
  state: () => null,
  maxSteps: 20,
  choices(w) {
    const { hasThread, canOpen, canMoveReply, canMoveThread } = w.snapshots.pane;
    const actions = [
      choice<Action>({ op: "switch" }, 2),
      choice<Action>({ op: "reply" }, 3),
      choice<Action>({ op: "clear" }, 2),
      choice<Action>({ op: "clearOther" }),
    ];
    if (canOpen) actions.push(choice<Action>({ op: "open" }, 2));
    if (hasThread) actions.push(choice<Action>({ op: "close" }, 2));
    if (canMoveThread) actions.push(choice<Action>({ op: "moveThread" }));
    if (canMoveReply) actions.push(choice<Action>({ op: "moveReply" }));
    return actions;
  },
  act(w, action) {
    w.hosts.pane.send(action);
  },
  check(w) {
    const { ready, marker, messageId, counts, total, badge } = w.snapshots.pane;
    assert(ready && marker === messageId, "opening-marker", `Expected ${marker}, got ${messageId}`);
    assert(badge <= total, "opening-count-exceeds-replies-after-move");
    for (const { id, expected, actual } of counts)
      assert(actual === expected, "thread-badge", `${id}: expected ${expected}, got ${actual}`);
  },
});
