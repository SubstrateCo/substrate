import type { AgentPresenceView } from "@substrate/contracts/agent-work";

import { turnMood, turnTone } from "../status";
import { turn } from "../test-support";
import { workspacePresenceLocation } from "../workspace-location";
import { presencePlacements, presenceStatus } from "./presence";
import { describe, expect, test } from "bun:test";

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

const names = (list: readonly AgentPresenceView[] | undefined) =>
  (list ?? []).map((entry) => entry.agent.name);

/** Where each entry shows in the top level and in the thread of `root`, as each pane lists. */
function panes(entries: AgentPresenceView[]) {
  const main = presencePlacements(entries, new Set(["root", "top"]), null);
  const thread = presencePlacements(entries, new Set(["root", "reply"]), "root");
  return {
    main: {
      anchored: Object.fromEntries([...main.anchored].map(([id, list]) => [id, names(list)])),
      notice: names(main.unanchored),
    },
    thread: {
      anchored: Object.fromEntries([...thread.anchored].map(([id, list]) => [id, names(list)])),
      notice: names(thread.unanchored),
    },
  };
}

describe("presence placement", () => {
  test("work shows under its listed anchor and only in the pane that lists it", () => {
    expect(
      panes([presence("top", "top"), presence("reply", "reply", "root"), presence("ask", "top")]),
    ).toEqual({
      main: { anchored: { top: ["top", "ask"] }, notice: [] },
      thread: { anchored: { reply: ["reply"] }, notice: [] },
    });
  });

  test("work that answers a thread's root shows once, under the root at the top level", () => {
    // Both panes list the root; the thread pane must not show it a second time.
    expect(panes([presence("root", "root", "root")])).toEqual({
      main: { anchored: { root: ["root"] }, notice: [] },
      thread: { anchored: {}, notice: [] },
    });
  });

  test("work without an anchor, or with one the pane has not loaded, shows in its pane's notice", () => {
    expect(
      panes([
        presence("post", null),
        presence("older", "unloaded"),
        presence("thread-post", null, "root"),
        presence("older-reply", "unloaded-reply", "root"),
      ]),
    ).toEqual({
      main: { anchored: {}, notice: ["post", "older"] },
      thread: { anchored: {}, notice: ["thread-post", "older-reply"] },
    });
  });

  test("a pane without a message set or thread takes every entry under its anchor", () => {
    const { anchored, unanchored } = presencePlacements([
      presence("top", "top"),
      presence("reply", "reply", "root"),
      presence("post", null, "root"),
    ]);
    expect([...anchored.keys()]).toEqual(["top", "reply"]);
    expect(names(unanchored)).toEqual(["post"]);
  });
});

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
