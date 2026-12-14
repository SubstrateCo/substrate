import { QueryClient } from "@tanstack/react-query";

import { patchConversationUnread, unreadCountsOptions } from "./read-state";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "start" | "deliver" | "invalidate" | "refresh" };
const location = { organizationId: "org", conversationId: "chat" };
const key = unreadCountsOptions("org").queryKey;
const rows = (count: number) => [
  {
    conversationId: "chat",
    unreadCount: count,
    mentionCount: 0,
    badgeCount: 0,
    firstUnreadMessageId: "first",
    unreadReplyThreadIds: [],
  },
];

function open() {
  const client = new QueryClient();
  let count = 1;
  let stale = false;
  let deliver: (() => Promise<boolean>) | undefined;
  let obsolete = false;
  let correctDisposition = true;
  client.setQueryData(key, rows(count));
  return {
    async act({ op }: Action) {
      if (op === "start") {
        const response = Promise.withResolvers<ReturnType<typeof rows>>();
        const pending = patchConversationUnread(client, location, { load: () => response.promise });
        obsolete = false;
        deliver = () => {
          response.resolve([]);
          return pending;
        };
      } else if (op === "deliver") {
        const applied = await deliver!();
        correctDisposition = applied === !obsolete;
        if (!obsolete) count = 0;
        deliver = undefined;
      } else if (op === "invalidate") {
        await client.invalidateQueries({ queryKey: key, refetchType: "none" });
        stale = true;
        obsolete = true;
      } else {
        const refresh = async () => rows(++count);
        await client.query({ queryKey: key, staleTime: 0, queryFn: refresh });
        stale = false;
        obsolete = true;
      }
      return null;
    },
    observe: () => ({
      pending: !!deliver,
      stale,
      count,
      correctDisposition,
      invalidated: client.getQueryState(key)?.isInvalidated,
      displayed: client.getQueryData(key)?.[0]?.unreadCount ?? 0,
    }),
    async close() {
      await deliver?.();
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
  id: "late-unread-patch",
  hosts: { pane },
  state: () => null,
  maxSteps: 12,
  choices(w) {
    const { pending, stale } = w.snapshots.pane;
    const actions = [choice<Action>({ op: "refresh" }), choice<Action>({ op: "invalidate" })];
    if (pending || !stale) actions.push(choice<Action>({ op: pending ? "deliver" : "start" }, 3));
    return actions;
  },
  act(w, action) {
    w.hosts.pane.send(action);
  },
  check(w) {
    const { stale, invalidated, count, displayed, correctDisposition } = w.snapshots.pane;
    assert(correctDisposition, "request-fallback", "Only obsolete responses need reconciliation");
    assert(
      stale === invalidated,
      "keep-invalidation",
      "A late response cleared a newer invalidation",
    );
    assert(count === displayed, "keep-newer-unread", `Expected ${count}, got ${displayed}`);
  },
});
