import {
  agentHeaderStatus,
  agentStatus,
  attentionReasonText,
  itemStatus,
  turnLabel,
  turnMood,
  turnTone,
  type ItemContext,
} from "./status";
import { item, status, turn } from "./test-support";
import { formatDuration, ordinal } from "./time";
import { describe, expect, test } from "bun:test";

const now = Date.parse("2026-11-08T10:01:05Z");
const started = { startedAt: "2026-11-08T10:00:00Z" };
const turnStatus = (...[value, at, request]: Parameters<typeof turnLabel>) => ({
  tone: turnTone(value, request),
  label: turnLabel(value, at, request),
});

test("failed work shows its reported cause and action instead of the generic label", () => {
  const error = "Sign in to the model provider on the home desktop, then retry.";
  expect(attentionReasonText("failed", "Researcher", error)).toBe(error);
  expect(attentionReasonText("failed", "Researcher", "   ")).toBe(
    attentionReasonText("failed", "Researcher"),
  );
  expect(attentionReasonText("uncertain_input", "Researcher", error)).toBe(
    "We couldn’t confirm Researcher received this message",
  );
});

describe("turn labels", () => {
  test("an open request comes before every other state", () => {
    expect(turnStatus(turn(started), now, { kind: "proposal" })).toEqual({
      tone: "attention",
      label: "Needs your approval",
    });
    expect(turnStatus(turn(started), now, { kind: "question" }).label).toBe("Needs your answer");
  });

  test("working time counts from the start and stops when the turn ends", () => {
    expect(turnStatus(turn(started), now).label).toBe("Working · 1m 05s");
    expect(turnStatus(turn({ ...started, status: "waiting" }), now).label).toBe("Working · 1m 05s");
    expect(
      turnStatus(
        turn({
          ...started,
          status: "completed",
          outcome: "replied",
          finishedAt: "2026-11-08T10:02:40Z",
        }),
        now,
      ),
    ).toEqual({ tone: "done", label: "Worked for 2m 40s" });
  });
});

describe("work mood", () => {
  test.each([
    ["assigned", "working", "thinking", "listening"],
    ["running", "working", "working", "listening"],
    ["waiting", "working", "listening", "listening"],
    ["stopping", "working", "waiting", "waiting"],
    ["completed", "done", null, null],
    ["cancelled", "idle", null, null],
    ["interrupted", "idle", null, null],
    ["needs_attention", "attention", null, null],
    ["failed", "failed", null, null],
  ] as const)("%s keeps its tone and request-specific mood", (state, tone, mood, requestMood) => {
    const value = turn({ status: state });
    expect(turnTone(value)).toBe(tone);
    expect(turnMood(value)).toBe(mood);
    expect(turnTone(value, { kind: "question" })).toBe("attention");
    expect(turnMood(value, { kind: "question" })).toBe(requestMood);
    expect(turnLabel(value, now, { kind: "question" })).toBe("Needs your answer");
  });

  test("silent memory work stays muted while retaining its memory-review label", () => {
    const value = turn({ status: "completed", outcome: "silent", sessionKind: "memory" });
    expect(turnStatus(value, now)).toEqual({ tone: "muted", label: "Reviewed its memory" });
    expect(turnMood(value)).toBeNull();
  });
});

describe("inbox item labels", () => {
  const context: ItemContext = {
    agentName: "Researcher",
    ahead: 0,
    busy: false,
    canInterrupt: false,
  };

  test("a held owner message waits for the busy agent and offers Send now", () => {
    expect(itemStatus(item({ held: true }), { ...context, canInterrupt: true })).toEqual({
      tone: "idle",
      label: "Queued · Researcher is busy",
      sendNow: true,
      uncertain: false,
    });
  });

  test("only confirmed steering is labelled as added to the run", () => {
    expect(itemStatus(item({ status: "submitted" }), context).label).toBe("Sending");
    expect(itemStatus(item({ status: "submitted", steered: true }), context).label).toBe(
      "Sending to current run",
    );
    expect(itemStatus(item({ status: "consumed", steered: true }), context).label).toBe(
      "Added to run",
    );
    expect(itemStatus(item({ status: "confirmed_unconsumed" }), context).label).toBe("Queued");
  });

  test("busy work in another topic and passive context cannot be interrupted", () => {
    expect(itemStatus(item({ held: true }), context).sendNow).toBe(false);
    expect(
      itemStatus(item({ held: true, source: "thread_context" }), { ...context, canInterrupt: true })
        .sendNow,
    ).toBe(false);
  });

  test("a queued message shows its place in line, or that other work runs first", () => {
    expect(itemStatus(item(), { ...context, ahead: 1 }).label).toBe("Queued · 2nd in line");
    expect(itemStatus(item(), { ...context, busy: true }).label).toBe("Queued · after other work");
  });

  test("a message for an agent on another desktop says why it waits", () => {
    expect(
      itemStatus(item(), { ...context, device: { id: "d", name: "MacBook", online: false } }).label,
    ).toBe("Waiting for MacBook · offline");
    expect(itemStatus(item(), { ...context, device: null }).label).toBe(
      "No desktop runs this agent",
    );
  });

  test("a message the agent may not have seen offers Resend and Discard, not Send now", () => {
    expect(itemStatus(item({ status: "uncertain" }), context)).toEqual({
      tone: "attention",
      label: "We couldn’t confirm Researcher received this message",
      sendNow: false,
      uncertain: true,
    });
    expect(itemStatus(item(), context).uncertain).toBe(false);
  });
});

describe("derived agent status", () => {
  test.each([null, { id: "d", name: "MacBook", online: false }])(
    "needs you takes priority over device availability %p in both displays",
    (device) => {
      const value = status({ state: "needs_you", device });
      expect(agentStatus(value)).toEqual({ tone: "attention", label: "Needs you" });
      expect(agentHeaderStatus(value, "dm")).toEqual({
        tone: "attention",
        label: "Needs you",
        mood: null,
        elsewhereConversationId: null,
      });
    },
  );

  test("offline is idle in the full status but attention in the compact header", () => {
    const device = { id: "d", name: "MacBook", online: false };
    expect(agentStatus(status({ device }))).toEqual({
      tone: "idle",
      label: "MacBook is offline",
    });
    const queued = status({ state: "queued", device });
    expect(agentStatus(queued)).toEqual({
      tone: "idle",
      label: "Waiting for MacBook · offline",
    });
    expect(agentHeaderStatus(queued, "dm")).toEqual({
      tone: "attention",
      label: "Offline",
      mood: null,
      elsewhereConversationId: null,
    });
  });

  test("no device, offline device, and live work read as the server derived them", () => {
    expect(agentStatus(status({ device: null })).label).toBe("No desktop runs this agent");
    expect(
      agentStatus(status({ state: "queued", device: { id: "d", name: "MacBook", online: false } }))
        .label,
    ).toBe("Waiting for MacBook · offline");
    expect(agentStatus(status({ state: "working", activity: "Reading files" })).label).toBe(
      "Working on MacBook",
    );
    expect(agentStatus(status({ state: "needs_you" })).tone).toBe("attention");
  });
});

describe("agent page header status", () => {
  test("disabled takes priority over offline, even without a live status", () => {
    const offline = status({ state: "queued", device: { id: "d", name: "Mac", online: false } });
    expect(agentHeaderStatus(offline, "dm", false)?.label).toBe("Disabled");
    expect(agentHeaderStatus(undefined, "dm", false)).toMatchObject({
      tone: "attention",
      label: "Disabled",
    });
    expect(agentHeaderStatus(offline, "dm", true)).toMatchObject({
      tone: "attention",
      label: "Offline",
    });
    expect(agentHeaderStatus(undefined, "dm", true)).toBeNull();
  });

  test("idle shows nothing; other states show one short word", () => {
    expect(agentHeaderStatus(status(), "dm")).toBeNull();
    expect(agentHeaderStatus(status({ state: "needs_you" }), "dm")).toMatchObject({
      tone: "attention",
      label: "Needs you",
    });
    expect(agentHeaderStatus(status({ state: "queued", queuedCount: 1 }), "dm")?.label).toBe(
      "Queued",
    );
    expect(agentHeaderStatus(status({ state: "queued", queuedCount: 3 }), "dm")?.label).toBe(
      "Queued · 3",
    );
    expect(agentHeaderStatus(status({ device: null }), "dm")?.label).toBe(
      "No desktop runs this agent",
    );
    expect(
      agentHeaderStatus(
        status({ state: "working", device: { id: "d", name: "MacBook", online: false } }),
        "dm",
      )?.label,
    ).toBe("Offline");
  });

  test("working names its place only when that place is not this page's conversation", () => {
    const working = (liveConversationId: string | null) =>
      agentHeaderStatus(
        status({ state: "working", liveConversationId, activity: "Reading files" }),
        "dm",
      );
    expect(working("dm")).toEqual({
      tone: "working",
      label: "Working",
      mood: "working",
      elsewhereConversationId: null,
    });
    expect(working("channel")?.elsewhereConversationId).toBe("channel");
    expect(working(null)?.elsewhereConversationId).toBeNull();
  });
});

describe("times", () => {
  test.each([
    [-5000, "0s"],
    [45_900, "45s"],
    [59_999, "59s"],
    [60_000, "1m 00s"],
    [185_000, "3m 05s"],
    [3_599_999, "59m 59s"],
    [3_600_000, "1h 00m 00s"],
    [3_720_000, "1h 02m 00s"],
    [4_986_000, "1h 23m 06s"],
  ])("formats %pms as %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });

  test.each([
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [4, "4th"],
    [11, "11th"],
    [12, "12th"],
    [22, "22nd"],
  ])("ordinal %p is %s", (value, text) => {
    expect(ordinal(value)).toBe(text);
  });
});
