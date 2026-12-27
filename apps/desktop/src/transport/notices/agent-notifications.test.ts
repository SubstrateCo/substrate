import type { AgentAlert } from "@substrate/contracts/attention";
import type { NoticeTarget } from "@substrate/contracts/notifications/notice";

import { sessionTokenCookie } from "../../auth/session-token.ts";
import { createAgentNotifications } from "./agent-notifications.ts";
import type { AlertPreferences, NativeAlert } from "./native-alerts.ts";
import { expect, jest, test } from "bun:test";

const item = (key: string, overrides: Partial<AgentAlert> = {}): AgentAlert => ({
  key,
  organizationId: "org",
  kind: "question",
  agentName: "Research",
  title: "Research has a question",
  body: "Which week?",
  createdAt: "2026-01-01T00:00:00.000Z",
  alert: true,
  ...overrides,
});
const hint = {
  version: 1,
  type: "change",
  domain: "agent-work",
  organizationId: "org",
  id: "event",
} as const;

function harness(
  initial: AgentAlert[],
  preferences: AlertPreferences = { preview: "full", sound: true, flash: "idle" },
) {
  const shown: { alert: NativeAlert; click: () => Promise<void>; open: boolean }[] = [];
  const opened: NoticeTarget[] = [];
  const state = {
    rows: initial,
    preferences,
    cookie: "better-auth.session_token=account",
    reads: 0,
    preferenceError: false,
    shown,
    opened,
  };
  const notifications = createAgentNotifications({
    read: async () => {
      state.reads++;
      return state.rows;
    },
    readPreferences: async () => {
      if (state.preferenceError) throw new Error("Preferences unavailable");
      return state.preferences;
    },
    sessionKey: () => sessionTokenCookie(state.cookie),
    show: (alert, click) => {
      const entry = { alert, click, open: true };
      state.shown.push(entry);
      return () => {
        entry.open = false;
      };
    },
    open: (target) => {
      state.opened.push(target);
    },
    now: () => 0,
  });
  const open = () => state.shown.filter((entry) => entry.open);
  return { state, notifications, open };
}

test("the first read only seeds, and a new item alerts once across unrelated cookie changes", async () => {
  const { state, notifications } = harness([item("request:old")]);
  await notifications.reconcile();
  expect(state.shown).toEqual([]);
  state.cookie += "; better-auth.session_data=updated";
  state.rows = [item("request:new"), item("request:old")];
  await notifications.reconcile();
  await notifications.reconcile();
  expect(state.shown.map((entry) => entry.alert)).toEqual([
    { title: "Research has a question", body: "Which week?", silent: false, flash: "idle" },
  ]);
  state.rows = [];
  await notifications.reconcile();
  state.rows = [item("request:new")];
  await notifications.reconcile();
  expect(state.shown).toHaveLength(1);
});

test("items the settings silence never alert, even after the silence ends", async () => {
  const { state, notifications } = harness([]);
  await notifications.reconcile();
  state.rows = [item("turn:muted", { alert: false })];
  await notifications.reconcile();
  state.rows = [item("turn:muted")];
  await notifications.reconcile();
  expect(state.shown).toEqual([]);
});

test("a click opens the Inbox of the item's workspace", async () => {
  const { state, notifications } = harness([]);
  await notifications.reconcile();
  state.rows = [item("routine:r", { organizationId: "org-b", kind: "routine" })];
  await notifications.reconcile();
  await state.shown[0]!.click();
  expect(state.opened).toEqual([{ kind: "feed", organizationId: "org-b" }]);
});

test("several new items collapse into one summary that replaces open alerts", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.reconcile();
  state.rows = [item("request:a")];
  await notifications.reconcile();
  state.rows = [
    item("request:a"),
    item("turn:b", { organizationId: "org-b", createdAt: "2026-01-01T00:00:02.000Z" }),
    item("item:c", { createdAt: "2026-01-01T00:00:01.000Z" }),
  ];
  await notifications.reconcile();
  expect(open().map((entry) => entry.alert.title)).toEqual(["3 agent items need you"]);
  expect(open()[0]!.alert.body).toBe("Research has a question: Which week?");
  await open()[0]!.click();
  expect(state.opened).toEqual([{ kind: "feed", organizationId: "org-b" }]);
});

test("an alert closes once its item no longer needs the owner", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.reconcile();
  state.rows = [item("request:a")];
  await notifications.reconcile();
  expect(open()).toHaveLength(1);
  state.rows = [];
  await notifications.reconcile();
  expect(open()).toEqual([]);
});

test("a hidden preview shows neither the agent nor the text", async () => {
  const { state, notifications } = harness([], { preview: "hidden", sound: false, flash: "never" });
  await notifications.reconcile();
  state.rows = [item("request:a", { kind: "approval" })];
  await notifications.reconcile();
  expect(state.shown[0]!.alert).toEqual({
    title: "An agent needs your approval",
    body: "Open Substrate to see it.",
    silent: true,
    flash: "never",
  });
});

test("reconnect reloads preview preferences without reseeding unseen agent items", async () => {
  const { state, notifications } = harness([]);
  await notifications.reconcile();
  notifications.disconnect();
  state.preferences = { preview: "hidden", sound: false, flash: "never" };
  state.rows = [item("request:offline")];
  await notifications.reconcile();
  expect(state.shown.map((entry) => entry.alert)).toEqual([
    {
      title: "An agent has a question",
      body: "Open Substrate to see it.",
      silent: true,
      flash: "never",
    },
  ]);
});

test("failed preference reads hide previously full previews and successful changes recover", async () => {
  const { state, notifications } = harness([]);
  await notifications.reconcile();
  state.preferenceError = true;
  await notifications.receive({ ...hint, domain: "notification-preferences" });
  state.rows = [item("request:private")];
  await notifications.reconcile();
  expect(state.shown[0]!.alert.body).toBe("Open Substrate to see it.");
  expect(state.shown[0]!.alert.title).toBe("An agent has a question");

  state.preferenceError = false;
  await notifications.receive({ ...hint, domain: "notification-preferences" });
  state.rows = [...state.rows, item("request:recovered")];
  await notifications.reconcile();
  expect(state.shown[1]!.alert.body).toBe("Which week?");
  expect(state.shown[1]!.alert.title).toBe("Research has a question");
});

test("a workspace switch keeps the session; sign-out and another account clear it", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.reconcile();
  notifications.disconnect();
  state.rows = [item("request:a")];
  await notifications.reconcile();
  expect(open()).toHaveLength(1);

  const click = state.shown[0]!.click;
  state.cookie = "";
  notifications.disconnect();
  expect(open()).toEqual([]);
  await click();
  expect(state.opened).toEqual([]);

  state.cookie = "better-auth.session_token=another";
  state.rows = [item("request:a"), item("request:other")];
  await notifications.reconcile();
  expect(state.shown).toHaveLength(1);
  state.rows = [...state.rows, item("request:next")];
  await notifications.reconcile();
  expect(state.shown).toHaveLength(2);
});

test("forbidden clears open agent notices and invalidates their clicks even before the cookie changes", async () => {
  const { state, notifications, open } = harness([]);
  await notifications.reconcile();
  state.rows = [item("request:a")];
  await notifications.reconcile();
  const click = open()[0]!.click;
  await notifications.receive({ type: "status", status: "forbidden" });
  await click();
  expect(open()).toEqual([]);
  expect(state.opened).toEqual([]);
});

test("agent-work hints share one debounced read; other hints do not read", async () => {
  jest.useFakeTimers();
  try {
    const { state, notifications } = harness([]);
    await notifications.reconcile();
    state.rows = [item("request:a")];
    const first = notifications.receive(hint);
    const second = notifications.receive({ ...hint, organizationId: "org-b" });
    jest.advanceTimersByTime(999);
    await Promise.resolve();
    expect(state.reads).toBe(1);
    jest.advanceTimersByTime(1);
    await Promise.all([first, second]);
    expect(state.reads).toBe(2);
    expect(state.shown).toHaveLength(1);

    const ignored = [
      notifications.receive({ ...hint, scope: "activity" }),
      notifications.receive({ ...hint, scope: "host" }),
      notifications.receive({ ...hint, domain: "notifications" }),
    ];
    jest.advanceTimersByTime(1_000);
    await Promise.all(ignored);
    expect(state.reads).toBe(2);

    const pending = notifications.receive(hint);
    state.cookie = "";
    notifications.disconnect();
    jest.advanceTimersByTime(1_000);
    await pending;
    expect(state.reads).toBe(2);
  } finally {
    jest.useRealTimers();
  }
});
