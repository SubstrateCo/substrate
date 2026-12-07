import { preferences } from "./preferences";
import { describe, expect, it } from "bun:test";

describe("recent conversations", () => {
  it("separates visited IDs by account and workspace", () => {
    const scope = { userId: "user-a", organizationId: "workspace-a" };
    const key = preferences.recentConversations(scope).key;
    expect(key).not.toBe(preferences.recentConversations({ ...scope, userId: "user-b" }).key);
    expect(key).not.toBe(
      preferences.recentConversations({ ...scope, organizationId: "workspace-b" }).key,
    );
  });
});
