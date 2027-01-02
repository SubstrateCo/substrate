import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { messagesQueryOptions } from "../messaging/options";
import { unreadCountsOptions, type UnreadRows } from "../messaging/unread/read-state";
import { coveredReady, testChange, testRealtimeCache } from "./test-support";
import type { Message } from "@/api/messaging/requests";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { vi } from "bun:test";

type Action =
  | "move"
  | "read"
  | "readThread"
  | "reply"
  | "post"
  | "oldest"
  | "newest"
  | "duplicate"
  | "tick"
  | "refetch"
  | "remount"
  | "reloadHistory"
  | "reopenHistory"
  | "first"
  | "last"
  | "resume"
  | "reconnect"
  | "settle";

async function open() {
  vi.useFakeTimers();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hints: ReturnType<typeof testChange>[] = [];
  const responses: (() => void)[] = [];
  let last: ReturnType<typeof testChange> | undefined;
  let location = "a";
  const messages = [{ id: "root", conversation: location, unread: true }];
  // Replies travel with the root. Reading the timeline does not read the thread.
  let unreadReplies = 1;
  let replyId = 1;
  const rows = (): UnreadRows =>
    ["a", "b"].flatMap((conversationId) => {
      const pending = messages.filter((m) => m.conversation === conversationId && m.unread);
      const replies = conversationId === location ? unreadReplies : 0;
      return pending.length || replies
        ? [
            {
              conversationId,
              unreadCount: pending.length + replies,
              firstUnreadMessageId: pending[0]?.id ?? null,
              unreadReplyThreadIds: Array<string>(replies).fill("root"),
              mentionCount: 0,
              badgeCount: 0,
            },
          ]
        : [];
    });
  const delayed = <T>(sample: T) =>
    new Promise<T>((resolve) => responses.push(() => resolve(sample)));
  let deferFull = false;
  let deferHistory = false;
  const unread = new QueryObserver(client, {
    ...unreadCountsOptions("org"),
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      signal.throwIfAborted();
      return deferFull ? delayed(rows()) : rows();
    },
  });
  let unsubscribe = unread.subscribe(() => {});
  const ids = (conversation: string) =>
    messages.flatMap((m) => (m.conversation === conversation ? [m.id] : []));
  // SAFETY: only IDs and bodies are used for these top-level messages.
  const message = (id: string) => ({ id, body: "" }) as Message;
  const timelines = ["a", "b"].map((conversation) => {
    const observer = new QueryObserver(client, {
      ...messagesQueryOptions("org", conversation),
      staleTime: Infinity,
      queryFn: async ({ signal }) => {
        signal.throwIfAborted();
        const page = ids(conversation).map(message);
        return deferHistory ? delayed(page) : page;
      },
    });
    return { conversation, observer, stop: observer.subscribe(() => {}) };
  });
  const source = timelines[0]!;
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadMessages: async ({ data }) => {
      const page = ids(data.conversationId);
      const cursor = page.indexOf(data.afterMessageId!);
      if (cursor < 0) throw new Error("Cursor moved");
      return page.slice(cursor + 1).map(message);
    },
    loadUnread: ({ data }) =>
      delayed(rows().filter((r) => r.conversationId === data.conversationId)),
  });
  await cache.receive(coveredReady());

  async function deliver(index: number) {
    last = hints.splice(index, 1)[0]!;
    await cache.receive(last);
  }
  async function settle() {
    while (hints.length) await deliver(0);
    // Drain both burst windows and any fallback queued by a rejected patch.
    for (let pass = 0; pass < 4; pass++) {
      for (const finish of responses.splice(0)) finish();
      await advanceTimersAsync(15, 5);
    }
    assert(!responses.length && !unread.getCurrentResult().isFetching, "drained");
    for (const { conversation, observer } of timelines) {
      assert(!observer.getCurrentResult().isFetching, "history-drained");
      const actual = observer.getCurrentResult().data?.map((m) => m.id);
      const expected = ids(conversation);
      assert(
        actual?.join() === expected.join(),
        "timeline",
        `${conversation}: expected [${expected.join()}], got [${actual?.join()}]`,
      );
    }
    const summary = (list?: UnreadRows) =>
      list
        ?.map(
          (r) =>
            `${r.conversationId}:${r.unreadCount}:${r.firstUnreadMessageId}:${r.unreadReplyThreadIds.join()}`,
        )
        .sort()
        .join();
    const actual = summary(unread.getCurrentResult().data);
    assert(actual === summary(rows()), "unread", `expected [${summary(rows())}], got [${actual}]`);
  }
  return {
    async act(op: Action) {
      if (op === "move") {
        // hintMessageMove emits a nameless messages hint at source and a broad destination hint.
        hints.push(
          testChange({ domain: "messaging", scope: "messages", conversationId: location }),
        );
        location = location === "a" ? "b" : "a";
        messages[0]!.conversation = location;
        hints.push(testChange({ domain: "messaging", conversationId: location }));
      } else if (op === "post") {
        const id = `00000000-0000-4000-8000-${String(messages.length).padStart(12, "0")}`;
        messages.push({ id, conversation: location, unread: true });
        hints.push(
          testChange({
            domain: "messaging",
            scope: "messages",
            conversationId: location,
            messageId: id,
            threadId: null,
          }),
        );
      } else if (op === "reply") {
        unreadReplies++;
        hints.push(
          testChange({
            domain: "messaging",
            scope: "messages",
            conversationId: location,
            threadId: "root",
            messageId: `reply-${++replyId}`,
          }),
        );
      } else if (op === "read" || op === "readThread") {
        if (op === "readThread") unreadReplies = 0;
        else for (const m of messages) if (m.conversation === location) m.unread = false;
        hints.push(testChange({ domain: "messaging", scope: "read", conversationId: location }));
      } else if (op === "oldest" || op === "newest") await deliver(op === "oldest" ? 0 : -1);
      else if (op === "duplicate") await cache.receive(last!);
      else if (op === "tick") await advanceTimersAsync(5);
      else if (op === "refetch") {
        deferFull = true;
        void unread.refetch();
        deferFull = false;
      } else if (op === "remount") {
        unsubscribe();
        unsubscribe = unread.subscribe(() => {});
      } else if (op === "reloadHistory") {
        deferHistory = true;
        void source.observer.refetch();
        deferHistory = false;
      } else if (op === "reopenHistory") {
        source.stop();
        source.stop = source.observer.subscribe(() => {});
      } else if (op === "first" || op === "last") {
        responses.splice(op === "first" ? 0 : -1, 1)[0]!();
        await advanceTimersAsync(0);
      } else if (op === "resume") {
        const changes = hints.splice(0).map((hint) => ({ ...hint, ageMs: 1 }));
        await cache.receive({ ...coveredReady({ changes }), resumed: true });
      } else if (op === "reconnect") {
        hints.length = 0;
        await cache.receive(coveredReady());
      } else await settle();
      return null;
    },
    observe: () => ({
      queued: hints.length,
      pending: responses.length,
      delivered: !!last,
      fetching: unread.getCurrentResult().isFetching,
      history: source.observer.getCurrentResult().isFetching,
      readable: messages.some((m) => m.conversation === location && m.unread),
      unreadReplies,
    }),
    close() {
      cache.dispose();
      unsubscribe();
      for (const timeline of timelines) timeline.stop();
      for (const finish of responses) finish();
      client.clear();
      vi.useRealTimers();
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;
const page = host({
  open,
  act: (app: App, action: Action) => app.act(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

export default test<Action, null, { page: typeof page }>({
  id: "move-read-convergence",
  hosts: { page },
  state: () => null,
  maxSteps: 24,
  choices(w) {
    const { queued, pending, delivered, fetching, readable } = w.snapshots.page;
    const actions = [
      choice<Action>("move", 3),
      choice<Action>("post", 2),
      choice<Action>("reply", 2),
      choice<Action>("tick", 2),
    ];
    if (readable) actions.push(choice<Action>("read", 3));
    if (w.snapshots.page.unreadReplies) actions.push(choice<Action>("readThread", 4));
    if (queued) actions.push(choice<Action>("oldest", 5), choice<Action>("resume"));
    if (queued > 1) actions.push(choice<Action>("newest", 4));
    if (delivered) actions.push(choice<Action>("duplicate"));
    if (pending) actions.push(choice<Action>("first", 3));
    if (pending > 1) actions.push(choice<Action>("last", 3));
    if (fetching) actions.push(choice<Action>("remount", 3));
    else actions.push(choice<Action>("refetch", 2));
    actions.push(choice<Action>("reconnect"), choice<Action>("settle", 4));
    if (w.snapshots.page.history) actions.push(choice<Action>("reopenHistory", 3));
    else actions.push(choice<Action>("reloadHistory", 2));
    return actions;
  },
  act(w, action) {
    w.hosts.page.send(action);
  },
});
