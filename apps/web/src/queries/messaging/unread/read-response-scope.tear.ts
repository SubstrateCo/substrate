import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { realtimeHealth } from "../../realtime/health";
import { testRealtimeCache } from "../../realtime/test-support";
import { conversationReadOptions, type UnreadRows } from "./read-state";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { vi } from "bun:test";

type Action = { op: "replace" | "close" | "forbidden" | "ready" | "respond" | "advance" | "idle" };

async function open() {
  vi.useFakeTimers();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let allowed = true;
  let committed = false;
  let responded = false;
  let advanced = false;
  let nextViewer = false;
  let lifecycle: "original" | "replace" | "close" | "forbidden" = "original";
  let synced = false;
  const stops: (() => void)[] = [];
  const reads = new Map<string, number>();
  const response = Promise.withResolvers<{ read: true; moved: boolean; cleared: boolean }>();
  const rows = (): UnreadRows =>
    (committed ? ["sibling"] : ["private-chat", "sibling"]).map((conversationId) => ({
      conversationId,
      unreadCount: 1,
      badgeCount: 1,
      mentionCount: 0,
      firstUnreadMessageId: `${conversationId}-private-message`,
      unreadReplyThreadIds: [`${conversationId}-private-root`],
    }));
  function observe<T>(key: QueryKey, data: T, load: () => T, privateRead = false) {
    client.setQueryData(key, data);
    const queryFn = async () => {
      const hash = JSON.stringify(key);
      reads.set(hash, (reads.get(hash) ?? 0) + 1);
      if (privateRead && !allowed) throw new Error("Forbidden");
      return load();
    };
    stops.push(
      new QueryObserver(client, { queryKey: key, staleTime: Infinity, queryFn }).subscribe(
        () => {},
      ),
    );
    return key;
  }
  const session = observe(
    queryKeys.session,
    { user: { id: "viewer" } },
    () => ({ user: { id: nextViewer ? "next" : "viewer" } }),
    true,
  );
  const unread = observe(queryKeys.messageUnread("org"), rows(), rows, true);
  const notifications = observe(
    queryKeys.notificationUnread("org"),
    { unread: true },
    () => ({ unread: !committed }),
    true,
  );
  const attention = observe(queryKeys.attention("viewer"), 1, () => (committed ? 0 : 1), true);
  // Retained, not mounted: fallback must mark it stale; forbidden must remove it.
  const retained = queryKeys.attentionFocus("viewer", "org");
  client.setQueryData(retained, 1);
  const unrelated = [
    observe(queryKeys.notificationUnread("other"), { unread: true }, () => ({ unread: true })),
    observe(queryKeys.attentionFocus("viewer", "other"), 7, () => 7),
    observe(queryKeys.attention("next"), 9, () => 9),
  ];
  const fingerprint = (key: QueryKey) => {
    const state = client.getQueryState(key);
    return JSON.stringify({
      data: state?.data,
      invalidated: state?.isInvalidated,
      status: state?.status,
      reads: reads.get(JSON.stringify(key)) ?? 0,
    });
  };
  let scopeBefore: string[] | undefined;
  const checkScope = () => {
    if (scopeBefore)
      assert(
        unrelated.every((key, index) => fingerprint(key) === scopeBefore![index]),
        "late-response-scope-after-timers",
      );
  };
  let tracked = realtimeHealth.open("org");
  const makeCache = () =>
    testRealtimeCache(client, {
      userId: "viewer",
      onHealth: (health) => tracked.update({ health }),
    });
  let cache = makeCache();
  tracked.update({ socket: "connected" });
  const received = Promise.withResolvers<void>();
  const pending = new MutationObserver(
    client,
    conversationReadOptions(client, "org", undefined, async () => {
      committed = true;
      received.resolve();
      return response.promise;
    }),
  ).mutate({
    conversationId: "private-chat",
    threadId: "private-chat-private-root",
    messageId: "private-chat-private-message",
  });
  await received.promise;

  return {
    async act({ op }: Action) {
      if (op === "replace" || op === "close") {
        // Same ordering as RealtimeConnection cleanup and a same-workspace remount.
        tracked.close();
        cache.dispose();
        lifecycle = op;
        if (op === "replace") {
          tracked = realtimeHealth.open("org");
          cache = makeCache();
          tracked.update({ socket: "connected" });
        }
      } else if (op === "forbidden") {
        allowed = false;
        tracked.update({ socket: "forbidden" });
        await cache.forbidden();
        lifecycle = "forbidden";
      } else if (op === "ready") {
        // Uncovered ready reconciles the replacement's pre-commit cached snapshots.
        await cache.receive({ version: 1, type: "ready" });
        synced = true;
        await advanceTimersAsync(0);
        // The handshake may legitimately refresh other account queries. Isolate later POST work.
        if (scopeBefore) scopeBefore = unrelated.map(fingerprint);
      } else if (op === "respond") {
        if (lifecycle !== "forbidden") {
          nextViewer = true;
          client.setQueryData(session, { user: { id: "next" } });
        }
        scopeBefore = unrelated.map(fingerprint);
        response.resolve({ read: true, moved: true, cleared: true });
        await pending;
        responded = true;
      } else if (op === "advance") {
        await advanceTimersAsync(250);
        advanced = true;
      }
      await advanceTimersAsync(0);
      checkScope();
      if (lifecycle === "forbidden") {
        for (const key of [session, unread, notifications, attention, retained])
          assert(
            client.getQueryData(key) === undefined,
            "production-cleared-private-data-stays-absent",
            `Private query resurfaced: ${JSON.stringify(key)}`,
          );
      } else if (synced || advanced) {
        assert(
          JSON.stringify(client.getQueryData(unread)) === JSON.stringify(rows()),
          "late-response-preserves-sibling-unread",
        );
        assert(
          client.getQueryData<{ unread: boolean }>(notifications)?.unread === false &&
            client.getQueryData(attention) === 0,
          "late-response-reconciles-original-viewer",
        );
        if (advanced)
          assert(
            client.getQueryState(retained)?.isInvalidated === true,
            "retained-focus-stays-stale",
          );
      }
      return null;
    },
    observe: () => ({ lifecycle, synced, responded, advanced }),
    async close() {
      tracked.close();
      cache.dispose();
      response.resolve({ read: true, moved: true, cleared: true });
      await pending;
      await advanceTimersAsync(250);
      for (const stop of stops) stop();
      client.clear();
      vi.useRealTimers();
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;
const pane = host({
  open,
  act: (app: App, action: Action) => app.act(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

export default test<Action, null, { pane: typeof pane }>({
  id: "unread-late-read-response-scope",
  hosts: { pane },
  state: () => null,
  maxSteps: 5,
  choices(w) {
    const { lifecycle, synced, responded, advanced } = w.snapshots.pane;
    if (lifecycle === "original")
      return (["replace", "close", "forbidden"] as const).map((op) => choice<Action>({ op }));
    const actions = [];
    if (!responded) actions.push(choice<Action>({ op: "respond" }));
    if (lifecycle === "replace" && !synced) actions.push(choice<Action>({ op: "ready" }));
    if (responded && !advanced) actions.push(choice<Action>({ op: "advance" }));
    return actions.length ? actions : [choice<Action>({ op: "idle" })];
  },
  act(w, action) {
    w.hosts.pane.send(action);
  },
});
