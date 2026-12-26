import { outputLink, turnWorkLink } from "./links";
import { output, source, turn } from "./test-support";
import { expect, test } from "bun:test";

test("adding lower-priority locations never redirects work and hidden turns never link", () => {
  const date = "2026-12-10T00:00:00Z";
  const session = {
    origin: null,
    destination: { conversationId: "dm", threadId: "setup" },
    placeVisible: true,
  };
  for (const outputs of [[], [output("reply", date)]]) {
    for (const sourceMessages of [[], [source("ask", date)]]) {
      for (const matchedMessages of [[], [{ conversationId: "bugs", messageId: "bug" }]]) {
        const work = turn({ outputs, sourceMessages, matchedMessages });
        const expected =
          outputs[0]?.id ??
          sourceMessages[0]?.messageId ??
          matchedMessages[0]?.messageId ??
          "setup";
        expect(turnWorkLink("workspace", work, session)?.search.messageId).toBe(expected);
        expect(
          turnWorkLink("workspace", { ...work, placeVisible: false }, session),
        ).toBeUndefined();
      }
    }
  }
});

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

test("working navigation opens the newest source message, not the first one", () => {
  const work = turn({
    sourceMessages: [
      source("older", "2026-12-10T00:00:00Z", "old-place"),
      source("newer", "2026-12-10T00:01:00Z", "new-place"),
    ],
  });
  expect(turnWorkLink("workspace", work)).toMatchObject({
    to: "/messages",
    search: { workspaceId: "workspace", conversationId: "new-place", messageId: "newer" },
  });
});

test("working navigation prefers the published reply over its source", () => {
  const work = turn({
    sourceMessages: [source("ask", "2026-12-10T00:01:00Z", "source")],
    outputs: [
      {
        kind: "message",
        id: "reply",
        conversationId: "destination",
        threadId: null,
        createdAt: "2026-12-10T00:02:00Z",
      },
    ],
  });
  expect(turnWorkLink("workspace", work)).toMatchObject({
    search: { conversationId: "destination", messageId: "reply" },
  });
});

test("unanchored work opens its session thread, but hidden work has no destination", () => {
  const session = {
    origin: null,
    destination: { conversationId: "conversation", threadId: "thread" },
    placeVisible: true,
  };
  expect(turnWorkLink("workspace", turn(), session)).toMatchObject({
    search: { workspaceId: "workspace", conversationId: "conversation", messageId: "thread" },
  });
  expect(turnWorkLink("workspace", turn({ placeVisible: false }), session)).toBeUndefined();
  expect(turnWorkLink("workspace", turn(), { ...session, placeVisible: false })).toBeUndefined();
  expect(turnWorkLink("workspace", turn())).toBeUndefined();
});
