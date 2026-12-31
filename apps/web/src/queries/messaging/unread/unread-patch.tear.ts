import { MutationObserver, QueryClient } from "@tanstack/react-query";

import {
  conversationReadOptions,
  patchConversationUnread,
  unreadCountsOptions,
} from "./read-state";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "start" | "deliver" | "invalidate" | "refresh" | "read" | "commit" | "noop" };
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
  let recountCount = 0;
  let obsolete = false;
  let commit: (() => Promise<boolean>) | undefined;
  let readObsolete = false;
  let correctDisposition = true;
  client.setQueryData(key, rows(count));
  return {
    async act({ op }: Action) {
      if (op === "read") {
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<void>();
        const pending = new MutationObserver(
          client,
          conversationReadOptions(client, "org", true, async () => {
            started.resolve();
            await response.promise;
            return { read: true as const, moved: true, cleared: true, unread: null };
          }),
        ).mutate({ conversationId: "chat", messageId: "first", threadId: "thread" });
        await started.promise;
        readObsolete = false;
        commit = async () => {
          response.resolve();
          return (await pending).patched;
        };
      } else if (op === "commit") {
        correctDisposition = (await commit!()) === !readObsolete;
        if (!readObsolete) count = 0;
        commit = undefined;
      } else if (op === "start") {
        readObsolete = true;
        const response = Promise.withResolvers<ReturnType<typeof rows>>();
        const pending = patchConversationUnread(client, location, { load: () => response.promise });
        obsolete = false;
        recountCount = commit ? count + 1 : 0;
        deliver = () => {
          response.resolve(recountCount ? rows(recountCount) : []);
          return pending;
        };
      } else if (op === "noop") {
        // A no-op in another thread emits no hint. The superseded recount must request a reload.
        const result = await new MutationObserver(
          client,
          conversationReadOptions(client, "org", true, async () => ({
            read: true as const,
            moved: false,
            cleared: false,
          })),
        ).mutate({ conversationId: "chat", messageId: "reply", threadId: "other" });
        correctDisposition = !result.patched;
        obsolete = true;
      } else if (op === "deliver") {
        const applied = await deliver!();
        correctDisposition = applied === !obsolete;
        if (!obsolete) count = recountCount;
        deliver = undefined;
      } else if (op === "invalidate") {
        await client.invalidateQueries({ queryKey: key, refetchType: "none" });
        stale = true;
        readObsolete = true;
        obsolete = true;
      } else {
        const refresh = async () => rows(++count);
        await client.query({ queryKey: key, staleTime: 0, queryFn: refresh });
        stale = false;
        readObsolete = true;
        obsolete = true;
      }
      return null;
    },
    observe: () => ({
      pending: !!deliver,
      reading: !!commit,
      stale,
      count,
      correctDisposition,
      invalidated: client.getQueryState(key)?.isInvalidated,
      displayed: client.getQueryData(key)?.[0]?.unreadCount ?? 0,
    }),
    async close() {
      await deliver?.();
      await commit?.();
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
    const { pending, stale, reading } = w.snapshots.pane;
    const actions = [choice<Action>({ op: "refresh" }), choice<Action>({ op: "invalidate" })];
    if (pending || !stale) actions.push(choice<Action>({ op: pending ? "deliver" : "start" }, 3));
    if (reading) actions.push(choice<Action>({ op: "commit" }, 3));
    else if (!stale) actions.push(choice<Action>({ op: pending ? "noop" : "read" }, 3));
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
