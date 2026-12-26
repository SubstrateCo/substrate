import { hiddenConversation, type AgentWorkSessionView } from "@substrate/contracts/agent-work";

import { output, source, turn } from "./test-support";
import { workspaceTurnLocation } from "./workspace-location";
import { expect, test } from "bun:test";

const conversations = [
  { id: "dm", name: "Agent", kind: "agent_dm" as const, private: true, subject: null },
  { id: "launch", name: "launch", kind: "channel" as const, private: false, subject: null },
  { id: "product", name: "product", kind: "channel" as const, private: false, subject: null },
];

test("a ticket run names and opens the latest matched post instead of the setup DM", () => {
  const session: AgentWorkSessionView = {
    id: "session",
    userAgentId: "agent",
    key: null,
    kind: "subscription",
    origin: null,
    destination: { conversationId: "dm", threadId: "setup" },
    status: "idle",
    resetGeneration: 0,
    resetReason: null,
    placeVisible: true,
    createdAt: "2026-11-08T10:00:00Z",
    updatedAt: "2026-11-08T10:00:00Z",
  };
  const work = turn({
    sessionKind: "subscription",
    outputs: [{ kind: "record", entityType: "task", id: "ticket", createdAt: session.createdAt }],
    matchedMessages: [
      { conversationId: "launch", messageId: "older" },
      { conversationId: "product", messageId: "bug" },
    ],
  });
  const subjects = { setup: "Watch for bugs", bug: "Login fails" };
  const location = workspaceTurnLocation("workspace", work, session, conversations, subjects);
  expect(location.label).toBe("#product › Login fails");
  expect(location.shortLabel ?? location.label).toBe("#product › Login fails");
  expect(location.link?.search).toMatchObject({ conversationId: "product", messageId: "bug" });
  expect(workspaceTurnLocation("workspace", work, session, [], subjects)).toEqual({
    label: hiddenConversation,
    icon: "hidden",
  });
});

test("parallel rows name and link their own source, including its thread", () => {
  const first = workspaceTurnLocation(
    "workspace",
    turn({
      sourceMessages: [source("ask", "2026-12-10T00:01:00Z", "launch")],
    }),
    undefined,
    conversations,
    {},
  );
  const second = workspaceTurnLocation(
    "workspace",
    turn({
      id: "second",
      sourceMessages: [
        { ...source("other-ask", "2026-12-10T00:01:00Z", "product"), threadId: "thread" },
      ],
    }),
    undefined,
    conversations,
    { thread: "Update to-dos" },
  );
  expect(first.label).toBe("#launch");
  expect(first.link).toMatchObject({
    search: { workspaceId: "workspace", conversationId: "launch", messageId: "ask" },
  });
  expect(second.label).toBe("#product › Update to-dos");
  expect(second.shortLabel).toBe("Update to-dos");
  expect(second.link).toMatchObject({
    search: { conversationId: "product", messageId: "other-ask" },
  });
});

test("a reply in another place changes both the location label and the link", () => {
  const location = workspaceTurnLocation(
    "workspace",
    turn({
      sourceMessages: [source("ask", "2026-12-10T00:01:00Z", "launch")],
      outputs: [output("reply", "2026-12-10T00:02:00Z", "product")],
    }),
    undefined,
    conversations,
    {},
  );
  expect(location.label).toBe("#product");
  expect(location.link).toMatchObject({
    search: { conversationId: "product", messageId: "reply" },
  });
});

test("hidden work never exposes cached names, subjects or navigation", () => {
  const work = turn({
    placeVisible: false,
    sourceMessages: [source("ask", "2026-12-10T00:01:00Z", "launch")],
  });
  expect(
    workspaceTurnLocation("workspace", work, undefined, conversations, {
      [work.id]: "Secret task",
    }),
  ).toEqual({ label: hiddenConversation, icon: "hidden" });
});

test("a missing conversation does not expose an old subject or clickable destination", () => {
  const work = turn({ sourceMessages: [source("ask", "2026-12-10T00:01:00Z", "launch")] });
  expect(
    workspaceTurnLocation("workspace", work, undefined, [], { [work.id]: "Secret task" }),
  ).toEqual({ label: hiddenConversation, icon: "hidden" });
});

test("unanchored work uses its accessible subject without inventing a conversation link", () => {
  const location = workspaceTurnLocation("workspace", turn(), undefined, [], {
    turn: "Review the schedule",
  });
  expect(location).toEqual({ label: "Review the schedule", icon: "work" });
});
