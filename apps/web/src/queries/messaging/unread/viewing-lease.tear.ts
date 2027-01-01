import type { RealtimeView } from "@substrate/contracts/realtime";

import { createRealtimeHealth } from "../../realtime/health";
import { createRealtimeViewing } from "../../realtime/viewing";
import { createReadQueue } from "./read-queue";
import { viewConversation, viewingConnection } from "./read-state";
import { viewingClock } from "./test-support";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = {
  op:
    | "message"
    | "unreadMessage"
    | "clearMessage"
    | "blur"
    | "focus"
    | "goLive"
    | "goOffline"
    | "unreadHint"
    | "advance"
    | "failNext"
    | "closeWorkspace"
    | "stop";
};

const orgId = "org";
const conversationId = "00000000-0000-4000-8000-000000000001";
const key = `${orgId}:${conversationId}:`;

async function open() {
  const time = await viewingClock();
  const health = createRealtimeHealth();
  const viewing = createRealtimeViewing();
  const tracked = health.open(orgId);
  tracked.update({ socket: "connected", health: "fresh" });
  let heldViews: RealtimeView[] = [];
  const unbind = viewing.bind(orgId, (views) => {
    heldViews = views;
  });
  const queue = createReadQueue(() => health.isOpen(orgId));

  let foreground = true;
  let live = true;
  let closed = false;
  let stopped = false;
  let paneUnread = false;
  let failNext = false;
  let messageSeq = 0;
  let currentMessageId: string | undefined;
  let onForegroundChange: (() => void) | undefined;
  let onUnread: (() => void) | undefined;

  const sent: { messageId: string; viewing: boolean; renewal: boolean; failed: boolean }[] = [];
  let sentAfterCloseOrStop = false;
  let sentDuringLiveQuietTick = false;
  let skippedAfterFailure = false;
  let lastReadFailed = false;
  let listenersAttached = 0;

  const send = (messageId: string, isViewing: boolean, renewal = false) =>
    queue("read", async () => {
      if (closed || (stopped && isViewing)) sentAfterCloseOrStop = true;
      const shouldFail = failNext && isViewing;
      if (shouldFail) failNext = false;
      sent.push({ messageId, viewing: isViewing, renewal, failed: shouldFail });
      if (shouldFail) {
        if (!renewal) lastReadFailed = true;
        throw new Error("Unavailable");
      }
      if (isViewing) {
        lastReadFailed = false;
        paneUnread = false;
      }
    });

  const viewer = viewConversation(send, {
    clock: time.clock,
    isForeground: () => foreground,
    listen: (sync) => {
      listenersAttached++;
      onForegroundChange = sync;
      return () => {
        listenersAttached--;
        onForegroundChange = undefined;
      };
    },
    watchUnread: (unread) => {
      onUnread = unread;
      return () => {
        onUnread = undefined;
      };
    },
    isUnread: () => paneUnread,
    connection: viewingConnection(orgId, key, { conversationId }, queue, {
      health,
      viewing,
      clock: time.clock,
    }),
  });

  const settle = async (ms = 0) => {
    await time.advance(ms);
    await new Promise<void>((resolve) => setImmediate(resolve));
  };

  return {
    async act({ op }: Action) {
      if (op === "message" || op === "unreadMessage") {
        const hadFailedRead = lastReadFailed;
        const sentBefore = sent.length;
        const nextId = `m${++messageSeq}`;
        currentMessageId = nextId;
        if (op === "unreadMessage") paneUnread = true;
        viewer.update(nextId);
        await settle();
        const active = foreground && !closed && !stopped;
        const mustRead = hadFailedRead || op === "unreadMessage";
        if (active && mustRead && sent.length === sentBefore) skippedAfterFailure = true;
      } else if (op === "clearMessage") {
        currentMessageId = undefined;
        viewer.update(undefined);
        await settle();
      } else if (op === "blur") {
        foreground = false;
        onForegroundChange?.();
        await settle();
      } else if (op === "focus") {
        foreground = true;
        onForegroundChange?.();
        await settle();
      } else if (op === "goLive") {
        live = true;
        tracked.update({ socket: "connected", health: "fresh" });
        await settle();
      } else if (op === "goOffline") {
        live = false;
        tracked.update({ socket: "disconnected" });
        await settle(5_000);
      } else if (op === "unreadHint") {
        paneUnread = true;
        onUnread?.();
        await settle();
      } else if (op === "advance") {
        const quietLive =
          live && foreground && !closed && !stopped && !!currentMessageId && !lastReadFailed;
        const sentBefore = sent.length;
        await settle(30_000);
        if ((stopped || closed) && sent.length > sentBefore) sentAfterCloseOrStop = true;
        if (quietLive && sent.length > sentBefore) sentDuringLiveQuietTick = true;
      } else if (op === "failNext") {
        failNext = true;
      } else if (op === "closeWorkspace") {
        closed = true;
        live = false;
        tracked.close();
        await settle(6_000);
      } else {
        stopped = true;
        viewer.stop();
        await settle();
      }
      return null;
    },
    observe() {
      const expectsHold = !!currentMessageId && foreground && !stopped && !closed;
      return {
        hasMessage: !!currentMessageId,
        foreground,
        live,
        closed,
        stopped,
        paneUnread,
        failNext,
        heldCount: heldViews.length,
        expectsHold,
        listenersAttached,
        sentAfterCloseOrStop,
        sentDuringLiveQuietTick,
        skippedAfterFailure,
      };
    },
    async close() {
      if (!stopped) viewer.stop();
      unbind();
      tracked.close();
      await settle();
      await time[Symbol.asyncDispose]();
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
  id: "viewing-lease-lifecycle",
  hosts: { pane },
  state: () => null,
  maxSteps: 14,
  choices(w) {
    const { hasMessage, foreground, live, closed, stopped, failNext } = w.snapshots.pane;
    if (stopped) return [choice<Action>({ op: "advance" })];
    const actions: ReturnType<typeof choice<Action>>[] = [
      choice<Action>({ op: "message" }, 3),
      choice<Action>({ op: "unreadMessage" }, 2),
      choice<Action>({ op: "advance" }, 2),
      choice<Action>({ op: foreground ? "blur" : "focus" }, 2),
      choice<Action>({ op: "stop" }, 1),
    ];
    if (hasMessage) {
      actions.push(choice<Action>({ op: "clearMessage" }, 1));
      actions.push(choice<Action>({ op: "unreadHint" }, 2));
    }
    if (!failNext) actions.push(choice<Action>({ op: "failNext" }, 1));
    if (!closed) {
      actions.push(choice<Action>({ op: live ? "goOffline" : "goLive" }, 2));
      actions.push(choice<Action>({ op: "closeWorkspace" }, 1));
    }
    return actions;
  },
  act(w, action) {
    w.hosts.pane.send(action);
  },
  check(w) {
    const s = w.snapshots.pane;
    assert(
      !s.sentAfterCloseOrStop,
      "no-read-after-close",
      "A read was sent after the workspace closed or the pane stopped",
    );
    assert(
      !s.sentDuringLiveQuietTick,
      "live-stays-quiet",
      "A live viewing lease sent an unnecessary periodic renewal",
    );
    assert(
      !s.skippedAfterFailure,
      "no-skip-on-unread-or-failure",
      "An unread or post-failure message was skipped without sending a read",
    );
    assert(
      s.listenersAttached === (s.stopped ? 0 : 1),
      "pane-scoped-listeners",
      `Expected ${s.stopped ? 0 : 1} foreground listener, got ${s.listenersAttached}`,
    );
    if (!s.closed) {
      assert(
        s.heldCount === (s.expectsHold ? 1 : 0),
        "held-view-matches-foreground",
        `Expected held view count ${s.expectsHold ? 1 : 0}, got ${s.heldCount}`,
      );
    }
  },
});
