import {
  mobileShortcutsPreference,
  pageShortcut,
  shortcutKey,
  visitShortcut,
  type MobileShortcut,
} from "./mobile-shortcuts";
import { describe, expect, it } from "bun:test";

describe("mobile shortcuts", () => {
  it("keeps distinct threads in separate recent slots and returns to the exact target", () => {
    const first = pageShortcut(
      "/messages",
      { conversationId: "channel", messageId: "first" },
      "workspace",
    );
    const second = pageShortcut(
      "/messages",
      { conversationId: "channel", messageId: "second" },
      "workspace",
    );
    expect(visitShortcut(visitShortcut([], first), second)).toEqual([second, first]);
    expect(first).toEqual({
      kind: "page",
      pathname: "/messages",
      search: { workspaceId: "workspace", conversationId: "channel", messageId: "first" },
    });
  });

  it("moves a revisited destination to the front and bounds history to four", () => {
    const pages = ["messages", "agents", "tasks", "tables"].map((name) =>
      pageShortcut(`/${name}`, {}, "workspace"),
    );
    expect(visitShortcut(pages, pages[2]!)).toEqual([pages[2], pages[0], pages[1], pages[3]]);
    expect(visitShortcut(pages, { kind: "search" })).toEqual([
      { kind: "search" },
      ...pages.slice(0, 3),
    ]);
  });

  it("keeps one slot per thread while retaining the exact last selected reply", () => {
    const first: MobileShortcut = {
      kind: "page",
      pathname: "/messages",
      threadId: "root",
      search: { workspaceId: "workspace", conversationId: "channel", messageId: "reply-one" },
    };
    const second: MobileShortcut = {
      ...first,
      search: { ...first.search, messageId: "reply-two" },
    };
    expect(visitShortcut([first], second)).toEqual([second]);
  });

  it("does not split destinations because search keys are in another order", () => {
    expect(
      shortcutKey(pageShortcut("/tasks", { projectId: "project", taskId: "task" }, "workspace")),
    ).toBe(
      shortcutKey(pageShortcut("/tasks", { taskId: "task", projectId: "project" }, "workspace")),
    );
  });

  it("treats explicit route defaults and the seeded landing page as one destination", () => {
    const seed = pageShortcut("/tasks", {}, "workspace");
    const visited = pageShortcut("/tasks/", { tab: "tasks" }, "workspace");
    expect(visitShortcut([seed], visited)).toEqual([seed]);
    expect(
      shortcutKey({
        kind: "page",
        pathname: "/tasks",
        search: { workspaceId: "workspace", tab: "tasks", projectId: undefined },
      }),
    ).toBe(shortcutKey(seed));
    expect(shortcutKey(pageShortcut("/agents", { view: "messages" }, "workspace"))).toBe(
      shortcutKey(pageShortcut("/agents", {}, "workspace")),
    );
  });

  it("keeps non-default project tabs distinct but ignores tabs while a task is selected", () => {
    expect(
      shortcutKey(pageShortcut("/tasks", { projectId: "project", tab: "settings" }, "workspace")),
    ).not.toBe(shortcutKey(pageShortcut("/tasks", { projectId: "project" }, "workspace")));
    expect(
      shortcutKey(
        pageShortcut(
          "/tasks",
          { projectId: "project", taskId: "task", tab: "discussions" },
          "workspace",
        ),
      ),
    ).toBe(
      shortcutKey(pageShortcut("/tasks", { projectId: "project", taskId: "task" }, "workspace")),
    );
  });

  it("separates device history by account and workspace", () => {
    const first = mobileShortcutsPreference({ userId: "one", organizationId: "workspace" });
    expect(first.key).not.toBe(
      mobileShortcutsPreference({ userId: "two", organizationId: "workspace" }).key,
    );
    expect(first.key).not.toBe(
      mobileShortcutsPreference({ userId: "one", organizationId: "other" }).key,
    );
  });

  it("preserves selected records and structured source filters in exact return links", () => {
    const destination = pageShortcut(
      "/interactions",
      {
        interactionId: "interaction",
        sourceCalendarEntityIds: ["one", "two"],
        excludedSourceCalendarEntityIds: ["three"],
      },
      "workspace",
    );
    expect(destination).toEqual({
      kind: "page",
      pathname: "/interactions",
      search: {
        workspaceId: "workspace",
        interactionId: "interaction",
        sourceCalendarEntityIds: ["one", "two"],
        excludedSourceCalendarEntityIds: ["three"],
      },
    });
  });
});
