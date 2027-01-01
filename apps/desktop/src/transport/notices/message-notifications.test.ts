import type { NoticeTarget } from "@substrate/contracts/notifications/notice";

import { sessionTokenCookie } from "../../auth/session-token.ts";
import { createMessageNotifications, type MessageNotice } from "./message-notifications.ts";
import type { AlertPreferences, NativeAlert } from "./native-alerts.ts";
import { expect, jest, test } from "bun:test";

let clock = 0;
const notice = (id: string, overrides: Partial<MessageNotice> = {}): MessageNotice => ({
  id,
  messageId: id,
  conversationId: "conversation",
  entityId: null,
  entityType: null,
  location: null,
  kind: "message",
  readAt: null,
  alert: true,
  title: "New message",
  actorName: "Maya",
  excerpt: "Ready to ship",
  sourceName: "Launch",
  createdAt: id === "old" ? "2026-01-01T00:00:00.000Z" : "2026-01-01T00:00:01.000Z",
  ...overrides,
});
const change = {
  version: 1,
  type: "change",
  domain: "notifications",
  organizationId: "org",
  id: "event",
} as const;
const messageOf = (target: NoticeTarget) => (target.kind === "message" ? target.messageId : "");

/** Delivers a hint and runs its one-second batch window on fake timers. */
async function receiveBatched(
  notifications: ReturnType<typeof createMessageNotifications>,
): Promise<void> {
  const received = notifications.receive(change);
  jest.advanceTimersByTime(1_000);
  await received;
}

function harness(
  initial: MessageNotice[],
  preferences: AlertPreferences = { preview: "hidden", sound: true, flash: "idle" },
) {
  const shown: { alert: NativeAlert; click: () => Promise<void>; open: boolean }[] = [];
  const opened: NoticeTarget[] = [];
  const state = {
    rows: initial,
    preferences,
    cookie: "better-auth.session_token=account",
    shown,
    opened,
    reads: 0,
    focused: false,
  };
  const notifications = createMessageNotifications({
    read: async () => {
      state.reads++;
      return state.rows;
    },
    readPreferences: async () => state.preferences,
    sessionKey: () => sessionTokenCookie(state.cookie),
    show: (alert, click) => {
      if (state.focused) return undefined;
      const entry = { alert, click, open: true };
      state.shown.push(entry);
      return () => {
        entry.open = false;
      };
    },
    open: (target) => {
      state.opened.push(target);
    },
    now: () => clock,
  });
  const open = () => state.shown.filter((entry) => entry.open);
  return { state, notifications, open };
}

test("native alerts skip history, deduplicate hints, and recheck access before opening", async () => {
  jest.useFakeTimers();
  try {
    const { state, notifications } = harness([notice("old")]);
    await notifications.connect("org");
    expect(state.shown).toHaveLength(0);
    state.rows = [notice("new"), ...state.rows];
    await receiveBatched(notifications);
    await receiveBatched(notifications);
    expect(state.shown).toHaveLength(1);
    state.rows = [];
    await state.shown[0]!.click();
    expect(state.opened).toEqual([]);
  } finally {
    jest.useRealTimers();
  }
});

test("summary clicks do not open a feed after its notices become inaccessible", async () => {
  jest.useFakeTimers();
  try {
    const { state, notifications } = harness([]);
    await notifications.connect("org");
    state.rows = [notice("one"), notice("two", { conversationId: "another-conversation" })];
    await receiveBatched(notifications);
    expect(state.shown).toHaveLength(1);
    state.rows = [];
    await state.shown[0]!.click();
    expect(state.opened).toEqual([]);
    notifications.disconnect();
  } finally {
    jest.useRealTimers();
  }
});

test("suppressed alerts cause no read-hint fetch and do not silence the first background alert", async () => {
  jest.useFakeTimers();
  const { state, notifications, open } = harness([]);
  try {
    await notifications.connect("org");
    state.focused = true;
    state.rows = [notice("one")];
    await receiveBatched(notifications);
    const before = state.reads;
    const read = notifications.receive({ ...change, scope: "read" });
    jest.advanceTimersByTime(1000);
    await read;
    expect(state.reads - before).toBe(0);
    state.focused = false;
    state.rows = [notice("two"), ...state.rows];
    await receiveBatched(notifications);
    expect(open().map((item) => item.alert)).toMatchObject([
      { title: "New message", silent: false, flash: "idle" },
    ]);
  } finally {
    notifications.disconnect();
    jest.useRealTimers();
  }
});

test("a read hint reads the feed only to retract an open alert", async () => {
  jest.useFakeTimers();
  try {
    const { state, notifications, open } = harness([]);
    await notifications.connect("org");
    const read = async () => {
      const received = notifications.receive({ ...change, scope: "read" });
      jest.advanceTimersByTime(1_000);
      await received;
    };
    const before = state.reads;
    await read();
    expect(state.reads).toBe(before);
    state.rows = [notice("new")];
    await receiveBatched(notifications);
    expect(open()).toHaveLength(1);
    state.rows = [];
    await read();
    expect(state.reads).toBe(before + 2);
    expect(open()).toHaveLength(0);
  } finally {
    jest.useRealTimers();
  }
});

test.each(["refresh", "reconnect", "focused"])(
  "read hints during a feed read retract only displayed alerts (%s)",
  async (scenario) => {
    jest.useFakeTimers();
    const { state, notifications, open } = harness([]);
    try {
      await notifications.connect("org");
      state.focused = scenario === "focused";
      state.rows = [notice("new")];
      const refresh =
        scenario === "reconnect" ? notifications.connect("org") : notifications.reconcile();
      expect(state.reads).toBe(2);
      state.rows = [];
      const hints = [1, 2].map(() => notifications.receive({ ...change, scope: "read" }));
      await refresh;
      jest.advanceTimersByTime(1_000);
      await Promise.all(hints);
      expect(open()).toHaveLength(0);
      expect(state.reads).toBe(state.focused ? 2 : 3);
    } finally {
      notifications.disconnect();
      jest.useRealTimers();
    }
  },
);

test("with nothing unread at disconnect, every unread notification on return was missed", async () => {
  const { state, notifications } = harness([]);
  await notifications.connect("org");
  notifications.disconnect();
  state.rows = [notice("away")];
  await notifications.connect("org");
  expect(state.shown.map((entry) => entry.alert.title)).toEqual(["New message"]);
});

test("incoming hints share one device-side batch and disconnect cancels a pending batch", async () => {
  jest.useFakeTimers();
  try {
    const { state, notifications } = harness([]);
    await notifications.connect("org");
    state.rows = [notice("one")];
    const first = notifications.receive(change);
    state.rows = [notice("two"), ...state.rows];
    const second = notifications.receive(change);
    jest.advanceTimersByTime(999);
    await Promise.resolve();
    await Promise.resolve();
    expect(state.shown).toHaveLength(0);
    jest.advanceTimersByTime(1);
    await Promise.all([first, second]);
    expect(state.shown.map((entry) => entry.alert.title)).toEqual(["2 messages"]);

    state.rows = [notice("late"), ...state.rows];
    const pending = notifications.receive(change);
    notifications.disconnect();
    jest.advanceTimersByTime(1_000);
    await pending;
    expect(state.shown).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});

test("workspace/session changes discard in-flight alerts and old notification clicks", async () => {
  let resolve: ((rows: MessageNotice[]) => void) | undefined;
  let rows = [notice("old")];
  let delayed = false;
  let cookie = "one";
  const shown: (() => Promise<void>)[] = [];
  const opened: NoticeTarget[] = [];
  const notifications = createMessageNotifications({
    read: () =>
      delayed
        ? new Promise((done) => {
            resolve = done;
          })
        : Promise.resolve(rows),
    readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
    sessionKey: () => cookie,
    show: (_alert, click) => {
      shown.push(click);
      return () => {};
    },
    open: (target) => {
      opened.push(target);
    },
  });
  await notifications.connect("org");
  rows = [notice("new")];
  jest.useFakeTimers();
  try {
    await receiveBatched(notifications);
  } finally {
    jest.useRealTimers();
  }
  cookie = "two";
  await shown[0]!();
  expect(opened).toEqual([]);
  await notifications.connect("org");
  delayed = true;
  const pending = notifications.reconcile();
  await Promise.resolve();
  notifications.disconnect();
  resolve!([notice("late")]);
  await pending;
  expect(shown).toHaveLength(1);
});

test("periodic reconciliation recovers a missed hint without replaying old feed entries", async () => {
  const { state, notifications } = harness([notice("new")]);
  await notifications.connect("org");
  state.rows = [notice("missed"), notice("old")];
  await notifications.reconcile();
  expect(state.shown).toHaveLength(1);
  await state.shown[0]!.click();
  expect(state.opened.map(messageOf)).toEqual(["missed"]);
  notifications.disconnect();
  await state.shown[0]!.click();
  expect(state.opened.map(messageOf)).toEqual(["missed"]);
});

test("alerts missed while the socket was down arrive on the next ready, with no reads before it", async () => {
  let reads = 0;
  let rows = [notice("old")];
  const shown: string[] = [];
  const notifications = createMessageNotifications({
    read: async () => {
      reads++;
      return rows;
    },
    readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
    sessionKey: () => "account",
    show: (alert) => {
      shown.push(alert.title);
      return () => {};
    },
    open: () => {},
  });
  await notifications.connect("org");
  notifications.disconnect();
  rows = [notice("missed"), ...rows];
  await notifications.reconcile();
  expect(reads).toBe(1);
  await notifications.connect("org");
  expect(reads).toBe(2);
  expect(shown).toEqual(["New message"]);
});

test("native alerts ignore notifications already read on another device", async () => {
  const { state, notifications } = harness([]);
  await notifications.connect("org");
  state.rows = [notice("read", { readAt: "2026-01-01T00:00:02.000Z" })];
  await notifications.reconcile();
  expect(state.shown).toEqual([]);
});

test("notices the recipient's settings silence stay quiet", async () => {
  const { state, notifications } = harness([]);
  await notifications.connect("org");
  state.rows = [notice("muted", { alert: false })];
  await notifications.reconcile();
  expect(state.shown).toEqual([]);
});

test("a conversation alert closes once its notices are read or leave the feed, and others stay", async () => {
  const { state, notifications, open } = harness([notice("old")]);
  await notifications.connect("org");
  const arrivals = [
    notice("unread", { conversationId: "c1" }),
    notice("deleted", { conversationId: "c2" }),
    notice("read", { conversationId: "c3" }),
  ];
  state.rows = [];
  for (const row of arrivals) {
    state.rows = [row, ...state.rows];
    await notifications.reconcile();
  }
  expect(open()).toHaveLength(3);
  state.rows = [
    notice("unread", { conversationId: "c1" }),
    notice("read", { conversationId: "c3", readAt: "2026-01-01T00:00:02.000Z" }),
  ];
  await notifications.reconcile();
  expect(open()).toHaveLength(1);
  await open()[0]!.click();
  expect(state.opened.map(messageOf)).toEqual(["unread"]);
});

test("a periodic refresh visits each unchanged feed entry once without replaying history", async () => {
  const rows = Array.from({ length: 50 }, (_, index) => notice(String(index)));
  const { state, notifications } = harness(rows);
  await notifications.connect("org");
  let visits = 0;
  for (const [index, row] of rows.entries()) {
    Object.defineProperty(state.rows, index, {
      get() {
        visits++;
        return row;
      },
    });
  }
  await notifications.reconcile();
  expect(state.shown).toHaveLength(0);
  expect(visits).toBe(rows.length);
});

test("a read and an arrival in one refresh count only the remaining message", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.connect("org");
  state.rows = [notice("one")];
  await notifications.reconcile();
  state.rows = [notice("two"), notice("one", { readAt: "2026-01-01T00:00:03.000Z" })];
  await notifications.reconcile();
  expect(open().map((entry) => entry.alert.title)).toEqual(["New message"]);
  await open()[0]!.click();
  expect(state.opened.map(messageOf)).toEqual(["two"]);
});

test("new notices in one conversation replace its alert with a count", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.connect("org");
  state.rows = [notice("one", { createdAt: "2026-01-01T00:00:01.000Z" })];
  await notifications.reconcile();
  state.rows = [notice("two", { createdAt: "2026-01-01T00:00:02.000Z" }), ...state.rows];
  await notifications.reconcile();
  expect(open().map((entry) => entry.alert.title)).toEqual(["2 messages"]);
  state.rows = [
    notice("two", { createdAt: "2026-01-01T00:00:02.000Z", readAt: "2026-01-01T00:00:03.000Z" }),
    notice("one", { createdAt: "2026-01-01T00:00:01.000Z" }),
  ];
  await notifications.reconcile();
  expect(open()).toHaveLength(1);
  await open()[0]!.click();
  expect(state.opened.map(messageOf)).toEqual(["one"]);
});

test.each([2, 4])(
  "a burst across %i conversations shows one summary that opens the feed",
  async (count) => {
    clock = 0;
    const { state, notifications, open } = harness([]);
    await notifications.connect("org");
    state.rows = ["a", "b", "c", "d"]
      .slice(0, count)
      .map((id) => notice(id, { conversationId: id }));
    await notifications.reconcile();
    expect(open().map((entry) => entry.alert.title)).toEqual([`${count} messages`]);
    await open()[0]!.click();
    expect(state.opened).toEqual([{ kind: "feed", organizationId: "org" }]);
  },
);

test("alerts beyond the rate limit join one summary until the window passes", async () => {
  clock = 0;
  const { state, notifications, open } = harness([]);
  await notifications.connect("org");
  for (const [index, id] of ["a", "b", "c", "d"].entries()) {
    state.rows = [
      notice(id, { conversationId: id, createdAt: `2026-01-01T00:00:0${index + 1}.000Z` }),
      ...state.rows,
    ];
    await notifications.reconcile();
  }
  expect(open().map((entry) => entry.alert.title)).toEqual(["4 messages"]);
  clock = 120_000;
  for (const group of open()) group.open = false;
  state.rows = state.rows.map((row) => ({ ...row, readAt: "2026-01-01T00:00:09.000Z" }));
  await notifications.reconcile();
  state.rows = [notice("e", { conversationId: "e", createdAt: "2026-01-01T00:00:10.000Z" })];
  await notifications.reconcile();
  expect(open().map((entry) => entry.alert.title)).toEqual(["New message"]);
});

test("a burst plays one sound: updates and alerts soon after the first stay silent", async () => {
  clock = 0;
  const { state, notifications } = harness([]);
  await notifications.connect("org");
  state.rows = [notice("a", { conversationId: "a" })];
  await notifications.reconcile();
  clock = 2_000;
  state.rows = [
    notice("b", { conversationId: "b", createdAt: "2026-01-01T00:00:02.000Z" }),
    ...state.rows,
  ];
  await notifications.reconcile();
  clock = 3_000;
  state.rows = [
    notice("a2", { conversationId: "a", createdAt: "2026-01-01T00:00:03.000Z" }),
    ...state.rows,
  ];
  await notifications.reconcile();
  expect(state.shown.map((entry) => entry.alert.silent)).toEqual([false, true, true]);
  expect(state.shown[2]!.alert.flash).toBe("never");
  clock = 20_000;
  state.rows = [
    notice("c", { conversationId: "c", createdAt: "2026-01-01T00:00:04.000Z" }),
    ...state.rows,
  ];
  await notifications.reconcile();
  expect(state.shown.at(-1)!.alert.silent).toBe(false);
});

test("mixed bursts keep the latest permitted preview and count each type", async () => {
  const { state, notifications, open } = harness([], {
    preview: "full",
    sound: true,
    flash: "idle",
  });
  await notifications.connect("org");
  state.rows = [
    notice("new", { kind: "mention" }),
    notice("other", { conversationId: "other", excerpt: "Earlier" }),
  ];
  await notifications.reconcile();
  expect(open()[0]!.alert).toMatchObject({
    title: "1 mention · 1 message",
    body: "Maya mentioned you in Launch: Ready to ship",
  });
});

test("unrelated cookies preserve message reads and clicks; a token change blocks them", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.connect("org");
  state.cookie += "; better-auth.session_data=updated";
  state.rows = [notice("new")];
  await notifications.reconcile();
  const entry = open()[0]!;
  state.cookie = "theme=dark; better-auth.session_token=account";
  await entry.click();
  expect(state.opened.map(messageOf)).toEqual(["new"]);
  state.cookie = "better-auth.session_token=other";
  await entry.click();
  expect(state.opened).toHaveLength(1);
  notifications.disconnect();
});

test("a reconnect alerts once for unseen IDs tied with the newest timestamp", async () => {
  const { state, notifications, open } = harness([notice("known")]);
  await notifications.connect("org");
  notifications.disconnect();
  state.rows = [notice("new"), notice("known"), notice("old")];
  await notifications.connect("org");
  expect(open().map((entry) => entry.alert.title)).toEqual(["New message"]);
  await notifications.connect("org");
  expect(open()).toEqual([]);
  notifications.disconnect();
});

test("a reconnect summarizes what arrived while away; a first connect stays quiet", async () => {
  const { state, notifications, open } = harness([notice("old")]);
  await notifications.connect("org");
  expect(state.shown).toEqual([]);
  notifications.disconnect();
  state.rows = [
    notice("away", { createdAt: "2026-01-01T00:00:05.000Z" }),
    notice("quiet", { createdAt: "2026-01-01T00:00:06.000Z", alert: false }),
    notice("old"),
  ];
  await notifications.connect("org");
  expect(open().map((entry) => entry.alert.title)).toEqual(["New message"]);
  notifications.disconnect();
  state.cookie = "better-auth.session_token=other";
  await notifications.connect("org");
  expect(open()).toEqual([]);
});

test("assignments open their task", async () => {
  const { state, notifications } = harness([]);
  await notifications.connect("org");
  state.rows = [
    notice("task", {
      kind: "assignment",
      conversationId: null,
      messageId: null,
      entityId: "t1",
      entityType: "task",
      location: "p1",
      title: "Ship",
    }),
  ];
  await notifications.reconcile();
  expect(state.shown[0]!.alert.title).toBe("Task assigned to you");
  await state.shown[0]!.click();
  expect(state.opened).toEqual([
    { kind: "record", organizationId: "org", entityType: "task", location: "p1", entityId: "t1" },
  ]);
});

test("alerts follow the account's sound, flash and preview settings", async () => {
  const { state, notifications } = harness([], { preview: "full", sound: false, flash: "never" });
  await notifications.connect("org");
  state.rows = [notice("new")];
  await notifications.reconcile();
  expect(state.shown[0]!.alert).toEqual({
    title: "Maya · Launch",
    body: "Ready to ship",
    silent: true,
    flash: "never",
  });
  state.preferences = { preview: "hidden", sound: true, flash: "always" };
  await notifications.receive({ ...change, domain: "notification-preferences" });
  state.rows = [notice("next", { conversationId: "c2", createdAt: "2026-01-01T00:00:02.000Z" })];
  await notifications.reconcile();
  expect(state.shown[1]!.alert).toMatchObject({ silent: false, flash: "always" });
});

test("a failed initial feed read recovers quietly, then alerts for new arrivals", async () => {
  let available = false;
  let rows = [notice("old")];
  const alerts: string[] = [];
  const notifications = createMessageNotifications({
    read: async () => {
      if (!available) throw new Error("offline");
      return rows;
    },
    readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
    sessionKey: () => "account",
    show: () => {
      alerts.push("alert");
      return () => {};
    },
    open: () => {},
  });
  await notifications.connect("org");
  available = true;
  await notifications.reconcile();
  expect(alerts).toEqual([]);
  rows = [notice("new")];
  await notifications.reconcile();
  expect(alerts).toEqual(["alert"]);
});
