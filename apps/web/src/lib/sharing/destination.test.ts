import { shareDestinationURL } from "./destination";
import { expect, test } from "bun:test";

test("a workspace switch carries the chosen channel without the shared content", () => {
  const url = new URL(
    shareDestinationURL("draft", {
      organizationId: "work & home",
      conversationId: "channel",
    }),
    "https://substrate.test",
  );
  expect(url.pathname).toBe("/share/draft");
  expect([...url.searchParams]).toEqual([
    ["workspaceId", "work & home"],
    ["conversationId", "channel"],
  ]);
});
