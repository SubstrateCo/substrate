import type { AgentAlert } from "@substrate/contracts/attention";
import { noticeURL, type NoticeTarget } from "@substrate/contracts/notifications/notice";

import { bundledApplicationURL, navigateWorkspace } from "../../shell/navigation.ts";
import { createAccountMessageNotifications } from "./account-message-notifications.ts";
import { createAgentNotifications } from "./agent-notifications.ts";
import type { MessageNotice } from "./message-notifications.ts";
import { backgroundWorkspaceAlert, canShowNativeAlert, type NativeAlert } from "./native-alerts.ts";
import { expect, jest, test } from "bun:test";

const row = (id: string): MessageNotice => ({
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
  excerpt: "Hello",
  sourceName: "Chat",
  createdAt: "2026-01-01T00:00:01.000Z",
});
const hint = (workOrganizationId: string) =>
  ({
    version: 1,
    type: "change",
    domain: "attention",
    organizationId: "a",
    workOrganizationId,
    id: "event",
  }) as const;

test("background workspace alerts open their own workspace without reads on a switch", async () => {
  jest.useFakeTimers();
  try {
    const rows = new Map<string, MessageNotice[]>([
      ["a", []],
      ["b", []],
    ]);
    const reads: string[] = [];
    const clicks: (() => Promise<void>)[] = [];
    const opened: NoticeTarget[] = [];
    const routes: string[] = [];
    const window = {
      loadURL: async (_url: string) => {},
      webContents: {
        getURL: () => `${bundledApplicationURL}/tasks?workspaceId=a`,
        send: (_channel: string, href: string) => routes.push(href),
      },
    };
    let workspaceReads = 0;
    const alerts = createAccountMessageNotifications({
      sessionKey: () => "account",
      workspaces: async () => {
        workspaceReads++;
        return ["a", "b"];
      },
      read: async (id) => {
        reads.push(id);
        return rows.get(id) ?? [];
      },
      readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
      show: (_alert, click) => {
        clicks.push(click);
        return () => {};
      },
      open: (target) => {
        opened.push(target);
        navigateWorkspace(
          window,
          noticeURL(target, bundledApplicationURL),
          bundledApplicationURL,
          true,
        );
      },
    });
    await alerts.ready();
    alerts.disconnect();
    await alerts.ready();
    expect([workspaceReads, reads]).toEqual([1, ["a", "b"]]);
    rows.set("b", [row("new")]);
    const pending = alerts.receive(hint("b"));
    const duplicate = alerts.receive(hint("b"));
    jest.advanceTimersByTime(1000);
    await Promise.all([pending, duplicate]);
    expect(reads).toEqual(["a", "b", "b"]);
    await clicks[0]!();
    expect(opened[0]).toMatchObject({ organizationId: "b", messageId: "new" });
    expect(routes).toEqual([
      "/messages?workspaceId=b&conversationId=conversation&messageId=new&messageView=auto",
    ]);
    alerts.reset();
  } finally {
    jest.useRealTimers();
  }
});

test("membership removal and account changes cancel alerts and stale clicks", async () => {
  jest.useFakeTimers();
  try {
    let session = "one";
    let workspaces = ["a", "b"];
    let rows: MessageNotice[] = [];
    const clicks: (() => Promise<void>)[] = [];
    const opened: NoticeTarget[] = [];
    let closed = 0;
    const alerts = createAccountMessageNotifications({
      sessionKey: () => session,
      workspaces: async () => workspaces,
      read: async (id) => (id === "b" ? rows : []),
      readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
      show: (_alert, click) => {
        clicks.push(click);
        return () => {
          closed++;
        };
      },
      open: (target) => {
        opened.push(target);
      },
    });
    await alerts.ready();
    rows = [row("new")];
    const pending = alerts.receive(hint("b"));
    jest.advanceTimersByTime(1000);
    await pending;
    workspaces = ["a"];
    await alerts.receive({ ...hint("b"), domain: "organization" });
    expect(closed).toBe(1);
    await clicks[0]!();
    expect(opened).toEqual([]);
    session = "two";
    alerts.disconnect();
    await alerts.ready();
    await alerts.receive(hint("b"));
    expect(clicks).toHaveLength(1);
    alerts.reset();
  } finally {
    jest.useRealTimers();
  }
});

test("a stale workspace lookup cannot start feeds for a different account", async () => {
  let session = "one";
  const lookup = Promise.withResolvers<string[]>();
  const reads: string[] = [];
  const alerts = createAccountMessageNotifications({
    sessionKey: () => session,
    workspaces: () => lookup.promise,
    read: async (id) => {
      reads.push(id);
      return [];
    },
    readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
    show: () => () => {},
    open: () => {},
  });
  const pending = alerts.ready();
  session = "two";
  alerts.disconnect();
  lookup.resolve(["a"]);
  await pending;
  expect(reads).toEqual([]);
});

test("a lost connection rechecks workspaces and catches up without restoring removed workspaces", async () => {
  let workspaces = ["a", "b"];
  const reads: string[] = [];
  const alerts = createAccountMessageNotifications({
    sessionKey: () => "account",
    workspaces: async () => workspaces,
    read: async (id) => {
      reads.push(id);
      return [];
    },
    readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
    show: () => () => {},
    open: () => {},
  });
  await alerts.ready();
  alerts.suspend();
  workspaces = ["b"];
  await alerts.ready();
  expect(reads).toEqual(["a", "b", "b"]);
  alerts.reset();
});

test("a background workspace summary navigates to that workspace and sign-out disables its click", async () => {
  jest.useFakeTimers();
  try {
    let session = "account";
    let rows: MessageNotice[] = [];
    const clicks: (() => Promise<void>)[] = [];
    const routes: string[] = [];
    let closed = 0;
    const window = {
      loadURL: async (_url: string) => {},
      webContents: {
        getURL: () => `${bundledApplicationURL}/tasks?workspaceId=a`,
        send: (_channel: string, href: string) => routes.push(href),
      },
    };
    const alerts = createAccountMessageNotifications({
      sessionKey: () => session,
      workspaces: async () => ["a", "b"],
      read: async (id) => (id === "b" ? rows : []),
      readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
      show: (_alert, click) => {
        clicks.push(click);
        return () => {
          closed++;
        };
      },
      open: (target) =>
        navigateWorkspace(
          window,
          noticeURL(target, bundledApplicationURL),
          bundledApplicationURL,
          true,
        ),
    });
    await alerts.ready();
    rows = [row("one"), { ...row("two"), conversationId: "other" }];
    const pending = alerts.receive(hint("b"));
    jest.advanceTimersByTime(1000);
    await pending;
    await clicks[0]!();
    expect(routes).toEqual(["/notifications?workspaceId=b"]);
    session = "";
    alerts.disconnect();
    expect(closed).toBe(1);
    await clicks[0]!();
    expect(routes).toHaveLength(1);
    alerts.reset();
  } finally {
    jest.useRealTimers();
  }
});

test("reconnecting catches up on a background workspace and ignores unknown attention hints", async () => {
  jest.useFakeTimers();
  try {
    let rows: MessageNotice[] = [];
    const reads: string[] = [];
    const clicks: (() => Promise<void>)[] = [];
    const opened: NoticeTarget[] = [];
    const alerts = createAccountMessageNotifications({
      sessionKey: () => "account",
      workspaces: async () => ["a", "b"],
      read: async (id) => {
        reads.push(id);
        return id === "b" ? rows : [];
      },
      readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
      show: (_alert, click) => {
        clicks.push(click);
        return () => {};
      },
      open: (target) => {
        opened.push(target);
      },
    });
    await alerts.ready();
    await alerts.receive(hint("unknown"));
    expect(reads).toEqual(["a", "b"]);
    alerts.suspend();
    rows = [row("away")];
    await alerts.ready();
    expect(reads).toEqual(["a", "b", "a", "b"]);
    expect(clicks).toHaveLength(1);
    await clicks[0]!();
    expect(opened).toEqual([{ kind: "feed", organizationId: "b" }]);
    alerts.reset();
  } finally {
    jest.useRealTimers();
  }
});

test("focused alerts show only eligible background workspace messages, not active or agent alerts", async () => {
  jest.useFakeTimers();
  try {
    const rows = new Map<string, MessageNotice[]>([
      ["a", []],
      ["b", []],
    ]);
    const shown: string[] = [];
    let active: string | null = "a";
    const show = (_alert: NativeAlert, _click: () => Promise<void>, organizationId?: string) => {
      if (!canShowNativeAlert(true, true, backgroundWorkspaceAlert(organizationId, active)))
        return undefined;
      shown.push(organizationId ?? "agent");
      return () => {};
    };
    const common = {
      sessionKey: () => "account",
      readPreferences: async () => ({
        preview: "hidden" as const,
        sound: false,
        flash: "never" as const,
      }),
      show,
      open: () => {},
    };
    const alerts = createAccountMessageNotifications({
      ...common,
      workspaces: async () => ["a", "b"],
      read: async (id) => rows.get(id) ?? [],
    });
    let agents: AgentAlert[] = [];
    const agentAlerts = createAgentNotifications({ ...common, read: async () => agents });
    await Promise.all([alerts.ready(), agentAlerts.reconcile()]);
    rows.set("a", [row("active")]);
    rows.set("b", [{ ...row("muted"), alert: false }]);
    const pending = [alerts.receive(hint("a")), alerts.receive(hint("b"))];
    jest.advanceTimersByTime(1000);
    await Promise.all(pending);
    expect(shown).toEqual([]);
    rows.set("b", [row("background"), ...rows.get("b")!]);
    const next = alerts.receive(hint("b"));
    jest.advanceTimersByTime(1000);
    await next;
    expect(shown).toEqual(["b"]);
    agents = [
      {
        key: "agent",
        organizationId: "b",
        kind: "question",
        agentName: "Agent",
        title: "Question",
        body: "Help",
        createdAt: "2026-01-01T00:00:01.000Z",
        alert: true,
      },
    ];
    await agentAlerts.reconcile(false);
    expect(shown).toEqual(["b"]);
    active = null;
    expect(backgroundWorkspaceAlert("b", active)).toBe(false);
    expect(canShowNativeAlert(false, true, true)).toBe(false);
    expect(canShowNativeAlert(true, false, false)).toBe(true);
    alerts.reset();
    agentAlerts.reset();
  } finally {
    jest.useRealTimers();
  }
});

test("switch replay refreshes only changed workspaces once and skips changes already read", async () => {
  let now = 1000;
  const reads: string[] = [];
  let rows: MessageNotice[] = [];
  const shown: string[] = [];
  const alerts = createAccountMessageNotifications({
    now: () => now,
    sessionKey: () => "account",
    workspaces: async () => ["a", "b", "c"],
    read: async (id) => {
      reads.push(id);
      return id === "b" ? rows : [];
    },
    readPreferences: async () => ({ preview: "hidden", sound: true, flash: "idle" }),
    show: (_alert, _click, id) => {
      shown.push(id!);
      return () => {};
    },
    open: () => {},
  });
  await alerts.ready();
  now = 1100;
  rows = [row("during-switch")];
  const replay = {
    version: 1 as const,
    type: "ready" as const,
    replay: {
      coveredMs: 200,
      changes: [
        { ...hint("b"), ageMs: 50 },
        { ...hint("b"), ageMs: 60 },
        { ...hint("c"), ageMs: 150 },
        { ...hint("unknown"), ageMs: 20 },
      ],
    },
  };
  await alerts.ready(replay);
  expect(reads).toEqual(["a", "b", "c", "b"]);
  expect(shown).toEqual(["b"]);
  now = 1110;
  await alerts.ready({
    ...replay,
    replay: {
      ...replay.replay,
      changes: replay.replay.changes.map((change) => ({ ...change, ageMs: change.ageMs + 10 })),
    },
  });
  expect(reads).toEqual(["a", "b", "c", "b"]);
  alerts.reset();
});
