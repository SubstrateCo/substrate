import { shownInSidebar } from "./hidden-conversations";
import { describe, expect, it } from "bun:test";

describe("hidden conversations", () => {
  const hidden = { id: "dm", sidebarHidden: true, unreadCount: 0 };

  it("leaves a read hidden conversation out of the sidebar", () => {
    expect(shownInSidebar(hidden, "other")).toBe(false);
  });

  it("lists a hidden conversation that has unread messages", () => {
    expect(shownInSidebar({ ...hidden, unreadCount: 2 })).toBe(true);
  });

  it("lists a hidden conversation while it is open", () => {
    expect(shownInSidebar(hidden, "dm")).toBe(true);
  });
});
