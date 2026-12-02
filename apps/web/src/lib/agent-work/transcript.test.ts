import type { TurnEventView } from "@substrate/contracts/agent-work";

import { groupTranscriptEntries, transcriptBody, transcriptEntries } from "./transcript";
import { usageLabel } from "./usage";
import { describe, expect, test } from "bun:test";

let seq = 0;
function event<K extends TurnEventView["kind"]>(
  kind: K,
  data: Extract<TurnEventView, { kind: K }>["data"],
  fields: { itemId?: string; attempt?: number; createdAt?: string } = {},
) {
  // SAFETY: kind and data come from the same K, which is one member of the TurnEventView union.
  return {
    turnId: "turn",
    seq: ++seq,
    attempt: fields.attempt ?? 1,
    kind,
    itemId: fields.itemId ?? null,
    data,
    createdAt: fields.createdAt ?? "2026-11-08T10:00:00Z",
  } as TurnEventView;
}

const entryKinds = (entries: ReturnType<typeof transcriptEntries>) =>
  entries.map((entry) =>
    entry.type === "step" ? [entry.type, entry.text, entry.state] : [entry.type],
  );

describe("transcript entries", () => {
  test("a tool's start and completion are one step; an open tool is current while working", () => {
    const events = [
      event("turn_started", {}),
      event("text", { text: "Let me look." }),
      event("tool_started", { itemType: "read", title: "Read README.md" }, { itemId: "t1" }),
      event("tool_completed", { status: "completed" }, { itemId: "t1" }),
      event("tool_started", { itemType: "shell", title: "Run tests" }, { itemId: "t2" }),
    ];
    expect(entryKinds(transcriptEntries(events, true))).toEqual([
      ["text"],
      ["step", "Read README.md", "done"],
      ["step", "Run tests", "current"],
    ]);
  });

  test("a failed tool is distinct from an unfinished tool in a stopped turn", () => {
    const events = [
      event("tool_started", { itemType: "shell", title: "Deploy" }, { itemId: "t1" }),
      event("tool_completed", { status: "failed" }, { itemId: "t1" }),
      event("tool_started", { itemType: "shell", title: "Retry" }, { itemId: "t2" }),
    ];
    expect(entryKinds(transcriptEntries(events, false))).toEqual([
      ["step", "Deploy", "error"],
      ["step", "Retry", "interrupted"],
    ]);
  });

  test("a new attempt starts a section and closes the tools the last attempt left open", () => {
    const events = [
      event("tool_started", { itemType: "shell", title: "Build" }, { itemId: "t1" }),
      event("text", { text: "Resuming." }, { attempt: 2 }),
    ];
    expect(entryKinds(transcriptEntries(events, true))).toEqual([
      ["step", "Build", "interrupted"],
      ["attempt"],
      ["text"],
    ]);
  });

  test("ACP tool kind and measured duration survive the local transcript projection", () => {
    const entries = transcriptEntries(
      [
        event("tool_started", { itemType: "execute", title: "Run checks" }, { itemId: "t1" }),
        event(
          "tool_completed",
          { status: "completed" },
          {
            itemId: "t1",
            createdAt: "2026-11-08T10:00:02.500Z",
          },
        ),
      ],
      false,
    );
    expect(entries[0]).toMatchObject({
      toolKind: "execute",
      durationMs: 2500,
      state: "done",
      startedAt: "2026-11-08T10:00:00Z",
    });
  });

  test("invalid or reversed clocks never show a fabricated duration", () => {
    for (const createdAt of ["invalid", "2026-11-08T09:59:00Z"]) {
      const entries = transcriptEntries(
        [
          event("tool_started", { itemType: "tool", title: "Check" }, { itemId: "t1" }),
          event("tool_completed", { status: "completed" }, { itemId: "t1", createdAt }),
        ],
        false,
      );
      expect(entries[0]).not.toHaveProperty("durationMs");
    }
  });

  test("tool groups preserve narrative, approvals and retry boundaries", () => {
    const entries = transcriptEntries(
      [
        event("tool_started", { itemType: "read", title: "Read" }, { itemId: "t1" }),
        event("tool_started", { itemType: "search", title: "Search" }, { itemId: "t2" }),
        event("request", { requestId: "r1", kind: "question" }),
        event("text", { text: "Continuing" }),
        event("tool_started", { itemType: "shell", title: "Test" }, { itemId: "t1", attempt: 2 }),
      ],
      true,
    );
    const groups = groupTranscriptEntries(entries);
    expect(groups.map((group) => group.type)).toEqual([
      "tools",
      "request",
      "text",
      "attempt",
      "tools",
    ]);
    expect(groups[0]).toMatchObject({
      steps: [{ state: "interrupted" }, { state: "interrupted" }],
    });
    expect(groups.at(-1)).toMatchObject({ steps: [{ state: "current" }] });
    expect(groupTranscriptEntries([])).toEqual([]);
  });

  test("requests, outputs, steered input and errors keep their place", () => {
    const events = [
      event("request", { requestId: "r1", kind: "question" }),
      event("input_consumed", { inputId: "i1" }),
      event("output", {
        kind: "record",
        entityType: "task",
        id: "task",
        createdAt: "2026-11-08T10:00:00Z",
      }),
      event("error", { code: "x", message: "Timed out" }),
    ];
    expect(entryKinds(transcriptEntries(events, false))).toEqual([
      ["request"],
      ["input"],
      ["output"],
      ["error"],
    ]);
  });
});

describe("usage", () => {
  test("missing usage is unavailable, never zero", () => {
    expect(usageLabel(null)).toBe("Unavailable");
    expect(usageLabel({})).toBe("Unavailable");
  });

  test("reported counts and context share show as reported", () => {
    expect(
      usageLabel({ inputTokens: 12_345, outputTokens: 980, contextUsed: 45, contextWindow: 100 }),
    ).toBe("12k in · 980 out · 45% of context");
  });
});

describe("transcriptBody", () => {
  const failure = new Error("Network request failed");
  const loadedTurn = { loading: false, loaded: true };
  const body = (input: Partial<Parameters<typeof transcriptBody>[0]>) =>
    transcriptBody({
      turn: loadedTurn,
      local: true,
      events: { loaded: false, pending: false },
      error: null,
      ...input,
    });

  test("work that is gone says why, before anything loads", () => {
    expect(body({ unavailable: "This work is gone", error: failure })).toEqual({
      kind: "unavailable",
      reason: "This work is gone",
    });
  });
  test("the timeline shows here only once this desktop has its events", () => {
    expect(body({ events: { loaded: true, pending: false }, error: failure }).kind).toBe(
      "timeline",
    );
    expect(body({ local: false, device: "Studio Mac" })).toEqual({
      kind: "elsewhere",
      notice: "Open Substrate on Studio Mac to see this transcript.",
    });
  });
  test("an unknown or loading local transcript is loading, not an error", () => {
    expect(body({ local: undefined, error: failure }).kind).toBe("loading");
    expect(body({ events: { loaded: false, pending: true } }).kind).toBe("loading");
    expect(body({ turn: { loading: true, loaded: false }, local: undefined }).kind).toBe("loading");
  });
  test("a failed read with nothing to show is an error", () => {
    expect(body({ turn: { loading: false, loaded: false }, error: failure })).toEqual({
      kind: "error",
      error: failure,
    });
    expect(body({ error: failure }).kind).toBe("error");
  });
});
