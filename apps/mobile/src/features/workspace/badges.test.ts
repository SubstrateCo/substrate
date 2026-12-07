import { badgeLabel, workspaceBadges } from "./badges";
import { describe, expect, test } from "bun:test";

const attention = (count: number, focus: number) => ({
  count,
  organizations: [
    { organizationId: "org", count: focus },
    { organizationId: "other", count: count - focus },
  ],
  timeZone: null,
});

describe("tab bar badges", () => {
  test("the Inbox dot counts only this workspace's Focus; the total counts every workspace", () => {
    const quiet = workspaceBadges({
      organizationId: "org",
      unreadMessages: false,
      agentsNeedYou: false,
      attention: attention(3, 0),
    });
    expect(quiet.inbox.unread).toBe(false);
    expect(quiet.total).toBe(3);
    const busy = workspaceBadges({
      organizationId: "org",
      unreadMessages: false,
      agentsNeedYou: false,
      attention: attention(3, 2),
    });
    expect(busy.inbox).toEqual({ unread: true, label: "needs your attention", tone: "primary" });
  });

  test("an agent that needs the person turns Agents and Inbox to the warning tone", () => {
    const badges = workspaceBadges({
      organizationId: "org",
      unreadMessages: true,
      agentsNeedYou: true,
      attention: attention(1, 1),
    });
    expect(badges.agents).toEqual({ unread: true, label: "needs you", tone: "warning" });
    expect(badges.inbox).toEqual({ unread: true, label: "needs your action", tone: "warning" });
    expect(badges.messages.unread).toBe(true);
  });

  test("reads that have not loaded or failed show no dot and no total", () => {
    const badges = workspaceBadges({
      organizationId: "org",
      unreadMessages: undefined,
      agentsNeedYou: undefined,
      attention: undefined,
    });
    expect([badges.messages.unread, badges.agents.unread, badges.inbox.unread]).toEqual([
      false,
      false,
      false,
    ]);
    expect(badges.total).toBe(0);
  });

  test("a dot is part of the tab's accessible name", () => {
    expect(badgeLabel("Chat", { unread: true, label: "unread messages", tone: "primary" })).toBe(
      "Chat, unread messages",
    );
    expect(badgeLabel("Chat", { unread: false, label: "unread messages", tone: "primary" })).toBe(
      "Chat",
    );
  });
});
