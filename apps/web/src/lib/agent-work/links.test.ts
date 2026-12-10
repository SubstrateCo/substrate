import { outputLink } from "./links";
import { expect, test } from "bun:test";

test("an agent-created channel opens its conversation in the output's workspace", () => {
  expect(
    outputLink("workspace", {
      kind: "record",
      entityType: "channel",
      id: "channel",
      createdAt: "2026-12-10T00:00:00Z",
    }),
  ).toMatchObject({
    to: "/messages",
    search: { workspaceId: "workspace", conversationId: "channel" },
  });
});
