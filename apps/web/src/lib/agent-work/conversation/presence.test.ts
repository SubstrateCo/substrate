import type { AgentPresenceView } from "@substrate/contracts/agent-work";

import { turnMood, turnTone } from "../status";
import { turn } from "../test-support";
import { workspacePresenceLocation } from "../workspace-location";
import { presenceStatus } from "./presence";
import { expect, test } from "bun:test";

function presence(
  name: string,
  anchorMessageId: string | null,
  threadId: string | null = null,
): AgentPresenceView {
  return {
    agent: { actorId: name, name, avatar: "avatar" },
    anchorMessageId,
    threadId,
    status: "running",
  };
}

test("a reader sees another person's agent as the owner sees a running or waiting turn", () => {
  for (const status of ["running", "waiting"] as const) {
    const owner = turn({ status });
    expect(presenceStatus({ status })).toMatchObject({
      tone: turnTone(owner),
      mood: turnMood(owner),
    });
  }
});

test("queued presence stops claiming to gather updates once its eligibility time passes", () => {
  const now = Date.now();
  const entry = { status: "queued" as const, availableAt: new Date(now + 60_000).toISOString() };
  expect(presenceStatus(entry, now)).toEqual({
    tone: "muted",
    mood: "waiting",
    label: "Gathering updates",
  });
  expect(presenceStatus(entry, now + 60_000).label).toBe("Queued");
  expect(presenceStatus({ status: "queued" }, now).label).toBe("Queued");
});

test("another owner's presence links to its anchor in the visible conversation", () => {
  const location = workspacePresenceLocation(
    "workspace",
    { id: "channel", name: "Design", kind: "channel", private: false },
    presence("other-agent", "reply", "root"),
  );
  expect(location.label).toBe("#Design › Thread");
  expect(location.icon).toBe("thread");
  expect(location.link.search).toEqual({
    workspaceId: "workspace",
    conversationId: "channel",
    messageId: "reply",
  });
});

test("presence without an anchor links to its thread or conversation", () => {
  const conversation = { id: "channel", name: "Design", kind: "channel" as const, private: false };
  const thread = workspacePresenceLocation(
    "workspace",
    conversation,
    presence("other-agent", null, "root"),
  );
  expect(thread.link.search.messageId).toBe("root");
  const top = workspacePresenceLocation("workspace", conversation, presence("other-agent", null));
  expect(top.label).toBe("#Design");
  expect(top.icon).toBe("channel");
  expect(top.link.search).toEqual({
    workspaceId: "workspace",
    conversationId: "channel",
    messageId: undefined,
  });
});
