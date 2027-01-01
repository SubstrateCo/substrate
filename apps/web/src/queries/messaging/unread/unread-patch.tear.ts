import { MutationObserver, QueryClient } from "@tanstack/react-query";

import {
  canPatchUnread,
  conversationReadOptions,
  patchConversationUnread,
  unreadCountsOptions,
  type UnreadRows,
} from "./read-state";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = {
  op:
    | "hint"
    | "deliver"
    | "deliverLatest"
    | "fail"
    | "read"
    | "commit"
    | "noop"
    | "readFail"
    | "invalidate"
    | "refresh"
    | "access"
    | "revoke";
};

const location = { organizationId: "org", conversationId: "chat" };
const key = unreadCountsOptions("org").queryKey;
const rows = (count: number): UnreadRows => [
  {
    conversationId: "chat",
    unreadCount: count,
    mentionCount: 0,
    badgeCount: 0,
    firstUnreadMessageId: "first",
    unreadReplyThreadIds: [],
  },
];

interface InFlightRecount {
  id: number;
  epoch: number;
  sampled: number;
  blockedByQueryEvent: boolean;
  resolve: (value: UnreadRows) => void;
  reject: (error: Error) => void;
  pending: Promise<boolean>;
}

function open() {
  const client = new QueryClient();
  let serverCount = 1;
  let expectedDisplayed = 1;
  let stale = false;
  let trust = 0;
  let latestStarted = 0;
  let latestWritten = 0;
  let needsSync = false;
  const inFlight: InFlightRecount[] = [];
  let pendingRead: { finish: (outcome: "commit" | "readFail") => Promise<void> } | undefined;
  let correctDisposition = true;
  let untrustedPatchWrote = false;
  client.setQueryData(key, rows(serverCount));

  const displayedCount = () => client.getQueryData<UnreadRows>(key)?.[0]?.unreadCount ?? 0;

  async function settleRecount(index: number, outcome: "deliver" | "fail") {
    const [item] = inFlight.splice(index, 1);
    if (!item) return;
    if (outcome === "fail") {
      item.reject(new Error("Unavailable"));
      const applied = await item.pending;
      correctDisposition = applied === false;
      needsSync = true;
    } else {
      const before = displayedCount();
      item.resolve(item.sampled ? rows(item.sampled) : []);
      const applied = await item.pending;
      const trusted = item.epoch === trust;
      const queryValid = !item.blockedByQueryEvent && !stale;
      const isLatest = item.id === latestStarted;
      const coveredByNewer = item.id < latestStarted && latestWritten > item.id;
      const shouldWrite = trusted && queryValid && isLatest;
      const expectedApplied = shouldWrite || (trusted && queryValid && coveredByNewer);
      if (shouldWrite) {
        latestWritten = item.id;
        expectedDisplayed = item.sampled;
        if (item.sampled === serverCount) needsSync = false;
      } else if (!coveredByNewer) {
        needsSync = true;
      }
      if (!trusted && displayedCount() !== before) untrustedPatchWrote = true;
      correctDisposition = applied === expectedApplied;
    }
    if (inFlight.length === 0) {
      latestStarted = 0;
      latestWritten = 0;
    }
  }

  return {
    async act({ op }: Action) {
      if (op === "hint") {
        serverCount = (serverCount + 1) % 4;
        const sampled = serverCount;
        const epoch = trust;
        const deferred = Promise.withResolvers<UnreadRows>();
        const patchable = canPatchUnread(client, "org");
        const pending = patchConversationUnread(client, location, {
          load: () => deferred.promise,
          shouldApply: () => epoch === trust,
        });
        if (!patchable) {
          correctDisposition = (await pending) === false;
          needsSync = true;
        } else {
          const id = ++latestStarted;
          inFlight.push({
            id,
            epoch,
            sampled,
            blockedByQueryEvent: false,
            resolve: deferred.resolve,
            reject: deferred.reject,
            pending,
          });
          correctDisposition = true;
        }
      } else if (op === "deliver") {
        await settleRecount(0, "deliver");
      } else if (op === "deliverLatest") {
        await settleRecount(inFlight.length - 1, "deliver");
      } else if (op === "fail") {
        await settleRecount(0, "fail");
      } else if (op === "read") {
        const started = Promise.withResolvers<void>();
        const response = Promise.withResolvers<"commit" | "readFail">();
        const pending = new MutationObserver(
          client,
          conversationReadOptions(client, "org", true, async () => {
            started.resolve();
            const outcome = await response.promise;
            if (outcome === "readFail") throw new Error("Unavailable");
            return { read: true as const, moved: true, cleared: true };
          }),
        ).mutate({ conversationId: "chat", messageId: "first", threadId: "thread" });
        await started.promise;
        pendingRead = {
          finish: async (outcome) => {
            response.resolve(outcome);
            await pending.catch(() => {});
          },
        };
        correctDisposition = true;
      } else if (op === "commit") {
        await pendingRead!.finish("commit");
        pendingRead = undefined;
        serverCount = 0;
        needsSync = true;
        correctDisposition = true;
      } else if (op === "noop") {
        await new MutationObserver(
          client,
          conversationReadOptions(client, "org", true, async () => ({
            read: true as const,
            moved: false,
            cleared: false,
          })),
        ).mutate({ conversationId: "chat", messageId: "reply", threadId: "other" });
        correctDisposition = true;
      } else if (op === "readFail") {
        if (pendingRead) {
          await pendingRead.finish("readFail");
          pendingRead = undefined;
        } else {
          await new MutationObserver(
            client,
            conversationReadOptions(client, "org", true, async () => {
              throw new Error("Unavailable");
            }),
          )
            .mutate({ conversationId: "chat", messageId: "reply", threadId: "other" })
            .catch(() => {});
        }
        correctDisposition = true;
      } else if (op === "invalidate") {
        await client.invalidateQueries({ queryKey: key, refetchType: "none" });
        stale = true;
        needsSync = true;
        for (const item of inFlight) item.blockedByQueryEvent = true;
        correctDisposition = true;
      } else if (op === "refresh") {
        const snapshot = serverCount;
        await client.query({
          queryKey: key,
          staleTime: 0,
          queryFn: async () => (snapshot ? rows(snapshot) : []),
        });
        stale = false;
        expectedDisplayed = snapshot;
        needsSync = false;
        for (const item of inFlight) item.blockedByQueryEvent = true;
        correctDisposition = true;
      } else if (op === "access") {
        trust++;
        if (inFlight.length) needsSync = true;
        correctDisposition = true;
      } else {
        trust++;
        await client.invalidateQueries({ queryKey: key, refetchType: "none" });
        stale = true;
        needsSync = true;
        for (const item of inFlight) item.blockedByQueryEvent = true;
        correctDisposition = true;
      }
      return null;
    },
    observe: () => ({
      inFlightCount: inFlight.length,
      reading: !!pendingRead,
      stale,
      needsSync,
      serverCount,
      expectedDisplayed,
      correctDisposition,
      untrustedPatchWrote,
      invalidated: client.getQueryState(key)?.isInvalidated,
      displayed: displayedCount(),
    }),
    async close() {
      while (inFlight.length) await settleRecount(0, "deliver");
      if (pendingRead) {
        await pendingRead.finish("readFail");
        pendingRead = undefined;
      }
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
  maxSteps: 14,
  choices(w) {
    const { inFlightCount, stale, reading } = w.snapshots.pane;
    const actions = [
      choice<Action>({ op: "refresh" }),
      choice<Action>({ op: "invalidate" }),
      choice<Action>({ op: "access" }),
      choice<Action>({ op: "revoke" }),
    ];
    if (inFlightCount < 2) actions.push(choice<Action>({ op: "hint" }, 3));
    if (inFlightCount > 0) {
      actions.push(choice<Action>({ op: "deliver" }, 3));
      actions.push(choice<Action>({ op: "fail" }, 1));
    }
    if (inFlightCount > 1) actions.push(choice<Action>({ op: "deliverLatest" }, 2));
    if (reading) {
      actions.push(choice<Action>({ op: "commit" }, 3));
      actions.push(choice<Action>({ op: "readFail" }, 1));
    } else {
      actions.push(choice<Action>({ op: "noop" }, 2));
      actions.push(choice<Action>({ op: "readFail" }, 1));
      if (!stale) actions.push(choice<Action>({ op: "read" }, 2));
    }
    return actions;
  },
  act(w, action) {
    w.hosts.pane.send(action);
  },
  check(w) {
    const {
      inFlightCount,
      reading,
      stale,
      needsSync,
      serverCount,
      invalidated,
      expectedDisplayed,
      displayed,
      correctDisposition,
      untrustedPatchWrote,
    } = w.snapshots.pane;
    assert(
      correctDisposition,
      "single-writer-disposition",
      "Row patch disposition disagreed with single-writer model",
    );
    assert(
      !untrustedPatchWrote,
      "drop-untrusted-patch",
      "An in-flight patch wrote after an access or trust epoch change",
    );
    assert(
      stale === invalidated,
      "keep-invalidation",
      "A late response cleared a newer invalidation",
    );
    assert(
      expectedDisplayed === displayed,
      "keep-newer-unread",
      `Expected ${expectedDisplayed}, got ${displayed}`,
    );
    const quiescent = inFlightCount === 0 && !reading && !stale;
    if (quiescent && !needsSync) {
      assert(
        displayed === serverCount,
        "quiescent-convergence",
        `Expected quiescent count ${serverCount}, got ${displayed}`,
      );
    }
  },
});
