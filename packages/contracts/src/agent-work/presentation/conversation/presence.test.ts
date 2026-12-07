import type { AgentPresenceView } from "@substrate/contracts/agent-work";

import { turnMood, turnTone } from "../status";
import { turn } from "../test-support";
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
