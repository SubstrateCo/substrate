import { turnEventsPageSize } from "@substrate/contracts/agent-work/desktop";

import { agentId, organizationId, runtimeFixture } from "../test-support.ts";
import type { AgentMetric } from "../metrics.ts";
import { reflectionCheckMs, reflectionIdleMs, reflectionTranscriptChars } from "./reflection.ts";
import { expect, test } from "bun:test";

type Fixture = Awaited<ReturnType<typeof runtimeFixture>>;

test("a failed transcript read retries without new evidence", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    await f.completeWithReply((await f.message()).turnId);
    const read = f.store.events.finishedForAgent;
    let reads = 0;
    f.store.events.finishedForAgent = async (...args) => {
      if (++reads === 1) throw new Error("read failed");
      return read(...args);
    };
    await f.advance(reflectionIdleMs);
    await f.tick();
    expect(reads).toBe(1);
    await f.advance(reflectionCheckMs);
    await f.tick();
    expect(keeper(f)).toBeDefined();
  } finally {
    await f.close();
  }
});

test("a failing metrics callback cannot prevent a review or its checkpoint", async () => {
  const f = await runtimeFixture({
    recordAgentMetric: () => {
      throw new Error("metrics unavailable");
    },
  });
  try {
    await f.runtime.start();
    const owner = await f.message({ body: "Keep this owner input." });
    await f.completeWithReply(owner.turnId);
    await f.advance(reflectionIdleMs);
    await f.tick();
    expect(f.turnCommand(keeper(f).turn.id).input.text).toContain("Keep this owner input.");
    await commitReview(f);
    expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeDefined();
  } finally {
    await f.close();
  }
});

function keeper(f: Fixture) {
  return [...f.control.turns.values()].filter((turn) => turn.session.kind === "memory").at(-1)!;
}

for (const correct of [true, false]) {
  test(`full notes allow one correction and ${correct ? "commit once" : "pause across restart until enough space opens"}`, async () => {
    const f = await runtimeFixture();
    try {
      const { createdIds } = await f.store.memories.apply(
        organizationId,
        agentId,
        Array.from({ length: 50 }, (_, i) => ({
          op: "add",
          scope: { kind: "notes" },
          text: `note ${i}`,
        })),
        { turnId: null, conversationId: null, threadId: null },
        f.now(),
      );
      await f.runtime.start();
      const first = await f.message({ body: "Notes 0 and 1 are resolved." });
      await f.completeWithReply(first.turnId);
      await f.advance(reflectionIdleMs);
      await f.tick();
      const review = keeper(f);
      const turnId = review.turn.id;
      expect(f.turnCommand(turnId).input.text).toContain('"notes":0');
      const adds = ["New note", "Other note"].map((text) => ({
        op: "add",
        scope: { kind: "notes" },
        text,
        sources: [{ kind: "turn", id: first.turnId }],
      }));
      const save = (clean: boolean) =>
        f.runtime.handleLocalTool({
          organizationId,
          agentId,
          sessionId: review.session.id,
          turn: { turnId, attempt: 1 },
          tool: "update_memory",
          input: {
            operations: clean
              ? [...adds, ...createdIds.slice(0, 2).map((id) => ({ op: "remove", id }))]
              : adds,
          },
        });
      expect(await save(false)).toMatchObject({
        success: false,
        error: { message: expect.stringContaining("2 more note slots") },
      });
      expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeUndefined();
      expect((await save(correct)).success).toBe(correct);
      if (!correct) expect((await save(true)).success).toBe(false);
      await f.emit(turnId, { type: "turn.completed", result: { status: "completed" } });
      const saved = await f.runtime.memoryList(agentId);
      expect(saved).toHaveLength(50);
      expect(saved.some((entry) => entry.text === "New note")).toBe(correct);
      const checkpoint = await f.store.memoryReflections.get(organizationId, agentId);
      if (correct) {
        expect(checkpoint).toBeDefined();
        expect(review.finished?.status).toBe("completed");
        return;
      }
      expect(checkpoint).toBeUndefined();
      expect(review.finished).toMatchObject({
        attentionReason: "memory_capacity",
        error: "Memory is full. This update needs 2 more note slots.",
      });
      await f.restart();
      await f.runtime.memoryRemove(createdIds[0]!);
      await f.advance(60 * 60_000);
      await f.tick();
      expect(f.hostCalls("submitReflect")).toHaveLength(1);
      await f.runtime.memoryRemove(createdIds[1]!);
      const list = f.store.memories.list;
      let reads = 0;
      f.store.memories.list = async (...args) => {
        if (++reads === 1) throw new Error("capacity read failed");
        return list(...args);
      };
      await f.advance(reflectionCheckMs);
      await f.tick();
      expect(reads).toBe(1);
      expect(f.hostCalls("submitReflect")).toHaveLength(1);
      await f.advance(reflectionCheckMs);
      await f.tick();
      expect(f.hostCalls("submitReflect").at(-1)?.body).toMatchObject({
        capacityRestored: { turnId, attempt: 1 },
      });
      expect(keeper(f).turn).toMatchObject({ id: turnId, attempt: 2 });
      await commitReview(f);
      expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeDefined();
    } finally {
      await f.close();
    }
  });
}

async function commitReview(f: Fixture) {
  const review = keeper(f);
  const result = await f.runtime.handleLocalTool({
    organizationId,
    agentId,
    sessionId: review.session.id,
    turn: { turnId: review.turn.id, attempt: review.turn.attempt },
    tool: "update_memory",
    input: { operations: [] },
  });
  expect(result.success).toBe(true);
  await f.emit(review.turn.id, { type: "turn.completed", result: { status: "completed" } });
}

test("reflection retains owner corrections submitted during an active turn in order", async () => {
  const f = await runtimeFixture({ capabilities: { steer: true, steerEvidence: true } });
  try {
    await f.runtime.start();
    const first = await f.message({ body: "Use ORIGINAL_FORMAT for reports." });
    const correction = f.ownerItem({
      dmReplyTo: first,
      body: "Actually use CORRECTED_FORMAT for reports.",
    });
    f.control.waiting.push(correction.item);
    await f.hint();
    await f.emit(first.turnId, { type: "input.consumed", inputId: correction.item.id });
    await f.completeWithReply(first.turnId);
    await f.advance(reflectionIdleMs);
    await f.tick();
    const input = f.turnCommand(keeper(f).turn.id).input.text;
    expect(input).toContain("ORIGINAL_FORMAT");
    expect(input).toContain("Actually use CORRECTED_FORMAT for reports.");
    expect(input.indexOf("ORIGINAL_FORMAT")).toBeLessThan(input.indexOf("CORRECTED_FORMAT"));
    const review = keeper(f);
    const result = await f.runtime.handleLocalTool({
      organizationId,
      agentId,
      sessionId: review.session.id,
      turn: { turnId: review.turn.id, attempt: review.turn.attempt },
      tool: "update_memory",
      input: {
        operations: [
          {
            op: "add",
            scope: { kind: "profile" },
            text: "Use CORRECTED_FORMAT for reports.",
            sources: [{ kind: "input", id: correction.item.id }],
          },
        ],
      },
    });
    expect(result.success).toBe(true);
    expect((await f.runtime.memoryList(agentId))[0]?.sources).toContainEqual(
      expect.objectContaining({ inputId: correction.item.id, private: true }),
    );
  } finally {
    await f.close();
  }
});

test("steering recalls current memory but persists only the original source input", async () => {
  const f = await runtimeFixture({ capabilities: { steer: true, steerEvidence: true } });
  try {
    await f.runtime.start();
    const first = await f.message({ body: "Initial source input." });
    await f.advance(1);
    const { createdIds } = await f.store.memories.apply(
      organizationId,
      agentId,
      [{ op: "add", scope: { kind: "notes" }, text: "Acme INJECTED_RECALLED_MEMORY" }],
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    const next = f.ownerItem({ dmReplyTo: first, body: "What is the Acme status?" });
    f.control.waiting.push(next.item);
    await f.hint();
    expect(
      f.commands.find((command) => command.type === "steer" && command.inputId === next.item.id),
    ).toMatchObject({ text: expect.stringContaining("INJECTED_RECALLED_MEMORY") });
    await f.store.memories.apply(
      organizationId,
      agentId,
      [{ op: "remove", id: createdIds[0]! }],
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    await f.completeWithReply(first.turnId);
    await f.advance(reflectionIdleMs);
    await f.tick();
    const text = f.turnCommand(keeper(f).turn.id).input.text;
    expect(text).toContain("What is the Acme status?");
    expect(text).not.toContain("INJECTED_RECALLED_MEMORY");
    expect(text).toContain("not proof of consumption");
    const review = keeper(f);
    const result = await f.runtime.handleLocalTool({
      organizationId,
      agentId,
      sessionId: review.session.id,
      turn: { turnId: review.turn.id, attempt: review.turn.attempt },
      tool: "update_memory",
      input: {
        operations: [
          {
            op: "add",
            scope: { kind: "profile" },
            text: "Report on Acme.",
            sources: [{ kind: "input", id: next.item.id }],
          },
        ],
      },
    });
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  } finally {
    await f.close();
  }
});

test("shared live input recalls matching public notes without private notes", async () => {
  const f = await runtimeFixture({ capabilities: { steer: true } });
  try {
    await f.runtime.start();
    const conversationId = crypto.randomUUID();
    const threadId = crypto.randomUUID();
    for (const privateNote of [true, false]) {
      await f.store.memories.apply(
        organizationId,
        agentId,
        [
          {
            op: "add",
            scope: { kind: "notes" },
            text: privateNote ? "Acme secret" : "Acme public",
          },
        ],
        { turnId: null, conversationId: null, threadId: null, private: privateNote },
        f.now(),
      );
    }
    await f.advance(1);
    await f.message({ conversationId, threadId });
    const next = f.ownerItem({ conversationId, threadId, body: "What about Acme?" });
    f.control.waiting.push(next.item);
    await f.hint();
    const command = f.commands.find((cmd) => cmd.type === "steer" && cmd.inputId === next.item.id);
    expect(command?.type === "steer" && command.text).toContain("Acme public");
    expect(command?.type === "steer" && command.text).not.toContain("Acme secret");
  } finally {
    await f.close();
  }
});

test("a transcript failure before steering reports the input undelivered", async () => {
  const f = await runtimeFixture({ capabilities: { steer: true } });
  try {
    await f.runtime.start();
    const first = await f.message();
    const append = f.store.events.append;
    f.store.events.append = async (...args) => {
      if (args[2].some((event) => event.kind === "input_submitted"))
        throw new Error("Write failed");
      return append(...args);
    };
    const next = f.ownerItem({ dmReplyTo: first, body: "Correct the report." });
    f.control.waiting.push(next.item);
    await f.hint();
    expect(f.commands.some((command) => command.type === "steer")).toBe(false);
    expect(f.hostCalls("receipt").at(-1)?.body).toMatchObject({
      receipt: { kind: "item", id: next.item.id, result: "undelivered" },
    });
  } finally {
    await f.close();
  }
});

test("a memory budget failure reports live input undelivered instead of losing its receipt", async () => {
  const f = await runtimeFixture({ capabilities: { steer: true, steerEvidence: true } });
  try {
    await f.runtime.start();
    const first = await f.message();
    await f.advance(1);
    await f.store.memories.apply(
      organizationId,
      agentId,
      Array.from({ length: 8 }, () => ({
        op: "add" as const,
        scope: { kind: "profile" as const },
        text: "界".repeat(500),
      })),
      { turnId: null, conversationId: null, threadId: null },
      f.now(),
    );
    const next = f.ownerItem({ dmReplyTo: first, body: "Please correct the report." });
    f.control.waiting.push(next.item);
    await f.hint();
    expect(
      f.commands.filter((command) => command.type === "steer" && command.inputId === next.item.id),
    ).toEqual([]);
    expect(f.hostCalls("receipt").at(-1)?.body).toMatchObject({
      receipt: { kind: "item", id: next.item.id, result: "undelivered" },
    });
  } finally {
    await f.close();
  }
});

test("a completed review with no update_memory call commits as a no-op, while a rejected call does not acknowledge its transcript", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message();
    await f.completeWithReply(first.turnId);
    await f.advance(reflectionIdleMs);
    await f.tick();
    const review = keeper(f);
    await f.emit(review.turn.id, { type: "turn.completed", result: { status: "completed" } });
    expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeDefined();
    expect(f.hostCalls("finish").at(-1)?.body).toMatchObject({ status: "completed" });

    const second = await f.message();
    await f.completeWithReply(second.turnId);
    await f.advance(reflectionIdleMs);
    await f.tick();
    const rejected = keeper(f);
    const before = await f.store.memoryReflections.get(organizationId, agentId);
    const result = await f.runtime.handleLocalTool({
      organizationId,
      agentId,
      sessionId: rejected.session.id,
      turn: { turnId: rejected.turn.id, attempt: rejected.turn.attempt },
      tool: "update_memory",
      input: {
        operations: [
          {
            op: "replace",
            id: crypto.randomUUID(),
            text: "Missing.",
            sources: [{ kind: "turn", id: second.turnId }],
          },
        ],
      },
    });
    expect(result.success).toBe(false);
    await f.emit(rejected.turn.id, { type: "turn.completed", result: { status: "completed" } });
    expect(await f.store.memoryReflections.get(organizationId, agentId)).toEqual(before);
    expect(f.hostCalls("finish").at(-1)?.body).toMatchObject({ status: "failed" });
  } finally {
    await f.close();
  }
});

test("epoch handoffs, routines, and silent subscription turns do not trigger a cold keeper session even past 2 hours", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    // 1. Routine turn alone advances the reflection cursor locally with 0 keeper turns.
    const routineSession = f.control.session("routine", crypto.randomUUID());
    const routineTurn = f.control.queueTurn({
      session: routineSession,
      items: [
        f.control.item(
          routineSession.id,
          {
            source: "routine",
            routineId: crypto.randomUUID(),
            revision: 1,
            scheduledAt: new Date(f.now()).toISOString(),
          },
          "Daily check.",
        ),
      ],
    });
    await f.runtime.sync();
    await f.settle();
    await f.emit(routineTurn.turn.id, { type: "turn.completed", result: { status: "completed" } });
    await f.advance(3 * 60 * 60_000);
    await f.tick();
    expect(f.hostCalls("submitReflect")).toHaveLength(0);
    expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeDefined();

    // 2. Silent subscription turn alone never hits an unconditional 2h floor.
    const subSession = f.control.session("subscription", crypto.randomUUID());
    const subTurn = f.control.queueTurn({
      session: subSession,
      items: [
        f.control.item(
          subSession.id,
          {
            source: "subscription_event",
            subscriptionId: crypto.randomUUID(),
            activityIds: [],
            messageIds: [],
            more: 0,
          },
          "Silent check.",
        ),
      ],
    });
    await f.runtime.sync();
    await f.settle();
    await f.emit(subTurn.turn.id, { type: "turn.completed", result: { status: "completed" } });
    await f.advance(3 * 60 * 60_000);
    await f.tick();
    expect(f.hostCalls("submitReflect")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

test("housekeeping does not checkpoint over an unfinished owner attempt", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const owner = {
      turnId: crypto.randomUUID(),
      attempt: 1,
      sessionId: crypto.randomUUID(),
      userAgentId: agentId,
      epoch: 0,
      envelope: '<turn session="dm" kind="interactive">UNFINISHED_OWNER</turn>',
      prefixHash: "",
      memoryCursor: null,
    };
    await f.store.turnRuns.begin(organizationId, owner, f.now());
    await f.store.events.append(
      organizationId,
      owner,
      [{ kind: "text", data: { text: "Unfinished owner work" } }],
      f.now(),
    );
    const routine = {
      ...owner,
      turnId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      envelope: '<turn session="routine" kind="unattended">routine</turn>',
    };
    await f.store.turnRuns.begin(organizationId, routine, f.now());
    await f.store.events.append(
      organizationId,
      routine,
      [{ kind: "turn_finished", data: { status: "completed", outcome: null } }],
      f.now(),
    );
    await f.advance(reflectionCheckMs);
    await f.tick();
    expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeUndefined();
    await f.store.events.append(
      organizationId,
      owner,
      [{ kind: "turn_finished", data: { status: "completed", outcome: null } }],
      f.now(),
    );
    await f.advance(reflectionIdleMs);
    await f.tick();
    expect(f.turnCommand(keeper(f).turn.id).input.text).toContain("UNFINISHED_OWNER");
  } finally {
    await f.close();
  }
});

test("reviews drain old unattended transcript segments across restart without skipping work", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const markers = ["FIRST_SEGMENT", "SECOND_SEGMENT", "THIRD_SEGMENT"];
    const cursors = [];
    for (const marker of markers) {
      const session = f.control.session("subscription", crypto.randomUUID());
      const turn = f.control.queueTurn({
        session,
        items: [
          f.control.item(
            session.id,
            {
              source: "subscription_event",
              subscriptionId: crypto.randomUUID(),
              activityIds: [],
              messageIds: [],
              more: 0,
            },
            "Review the record.",
          ),
        ],
      });
      await f.runtime.sync();
      await f.settle();
      await f.emit(turn.turn.id, {
        type: "text",
        text: `${marker}${"x".repeat(35_000)}`,
      });
      await f.store.events.append(
        organizationId,
        { turnId: turn.turn.id, attempt: 1 },
        [
          {
            kind: "output",
            data: {
              kind: "record",
              entityType: "task",
              id: crypto.randomUUID(),
              createdAt: new Date(f.now()).toISOString(),
            },
          },
        ],
        f.now(),
      );
      await f.emit(turn.turn.id, { type: "turn.completed", result: { status: "completed" } });
      cursors.push(await f.store.events.cursor(organizationId, agentId));
    }
    await f.advance(15 * 60_000);
    await f.tick();
    const first = keeper(f);
    const firstInput = f.turnCommand(first.turn.id).input.text;
    expect(firstInput).toContain(markers[0]!);
    expect(firstInput).not.toContain(markers[1]!);
    await commitReview(f);
    const checkpoint = await f.store.memoryReflections.get(organizationId, agentId);
    const reviewedThrough = Number(checkpoint?.through);
    expect(reviewedThrough).toBeGreaterThanOrEqual(Number(cursors[0]));
    expect(reviewedThrough).toBeLessThan(Number(cursors[1]));

    await f.restart();
    await f.advance(reflectionCheckMs);
    await f.tick();
    const second = keeper(f);
    expect(second.turn.id).not.toBe(first.turn.id);
    const secondInput = f.turnCommand(second.turn.id).input.text;
    expect(secondInput).toContain(markers[1]!);
    expect(secondInput).not.toContain(markers[0]!);
    expect(secondInput).not.toContain(markers[2]!);
    await commitReview(f);
    await f.advance(reflectionCheckMs);
    await f.tick();
    const third = keeper(f);
    expect(third.turn.id).not.toBe(second.turn.id);
    const thirdInput = f.turnCommand(third.turn.id).input.text;
    expect(thirdInput).toContain(markers[2]!);
    expect(thirdInput).not.toContain(markers[1]!);
    await commitReview(f);
    expect(
      Number((await f.store.memoryReflections.get(organizationId, agentId))?.through),
    ).toBeGreaterThanOrEqual(Number(cursors[2]));
    await f.advance(reflectionCheckMs);
    await f.tick();
    expect(keeper(f).turn.id).toBe(third.turn.id);
  } finally {
    await f.close();
  }
});

async function reviewInput(f: Fixture) {
  await f.advance(reflectionIdleMs);
  await f.tick();
  return f.turnCommand(keeper(f).turn.id).input.text;
}

test("three keeper sessions pause backlog for an hour across restart without acknowledging pending work", async () => {
  const metrics: AgentMetric[] = [];
  const f = await runtimeFixture({ recordAgentMetric: (sample) => metrics.push(sample) });
  try {
    await f.runtime.start();
    const cursors: string[] = [];
    for (let i = 0; i < 5; i++) {
      const owner = await f.message({ body: `OWNER_${i}` });
      await f.emit(owner.turnId, { type: "text", text: `BACKLOG_${i}${"x".repeat(35_000)}` });
      await f.completeWithReply(owner.turnId);
      cursors.push(await f.store.events.cursor(organizationId, agentId));
    }
    await f.advance(reflectionIdleMs);
    for (let i = 0; i < 3; i++) {
      await f.tick();
      expect(f.turnCommand(keeper(f).turn.id).input.text).toContain(`BACKLOG_${i}`);
      await commitReview(f);
      if (i < 2) await f.advance(reflectionCheckMs);
    }
    const checkpoint = await f.store.memoryReflections.get(organizationId, agentId);
    expect(Number(checkpoint?.through)).toBeLessThan(Number(cursors[3]));
    await f.restart();
    await f.advance(reflectionCheckMs);
    await f.tick();
    const freshOwner = await f.message({ body: "FRESH_OWNER_DURING_COOLDOWN" });
    await f.completeWithReply(freshOwner.turnId);
    await f.advance(reflectionCheckMs);
    await f.tick();
    await f.advance(reflectionIdleMs);
    await f.tick();
    expect(metrics.filter((sample) => sample.kind === "cooldown")).toEqual([{ kind: "cooldown" }]);
    await f.advance(42 * 60_000);
    await f.tick();
    expect(f.hostCalls("submitReflect")).toHaveLength(3);
    expect(await f.store.memoryReflections.get(organizationId, agentId)).toEqual(checkpoint);
    await f.advance(60_000);
    await f.tick();
    expect(f.hostCalls("submitReflect")).toHaveLength(4);
    expect(metrics.filter((sample) => sample.kind === "reviewSubmitted")).toEqual([
      { kind: "reviewSubmitted", reason: "owner" },
      { kind: "reviewSubmitted", reason: "backlog" },
      { kind: "reviewSubmitted", reason: "backlog" },
      { kind: "reviewSubmitted", reason: "backlog" },
    ]);
    expect(f.turnCommand(keeper(f).turn.id).input.text).toContain("BACKLOG_3");
  } finally {
    await f.close();
  }
});

function occurrences(text: string, part: string) {
  return text.split(part).length - 1;
}

test("a review joins text across transcript pages without gaps or duplicates", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const { turnId } = await f.message();
    const chunks = Array.from({ length: turnEventsPageSize + 1 }, (_, i) => ` ${i}`);
    await f.store.events.append(
      organizationId,
      { turnId, attempt: 1 },
      chunks.map((text) => ({ kind: "text", data: { text } })),
      f.now(),
    );
    await f.completeWithReply(turnId);
    expect(await reviewInput(f)).toContain(chunks.join(""));
  } finally {
    await f.close();
  }
});

test("a review shows the work without host bookkeeping and still acknowledges it", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message({ body: "OWNER_REQUEST" });
    await f.emit(first.turnId, {
      type: "usage.updated",
      usage: { contextUsed: 4242, contextWindow: 987_654 },
    });
    await f.emit(first.turnId, {
      type: "item.started",
      itemId: "tool-1",
      itemType: "tool",
      title: "Search the workspace",
    });
    await f.emit(first.turnId, { type: "item.completed", itemId: "tool-1", status: "completed" });
    await f.emit(first.turnId, { type: "text", text: "KEPT_TEXT" });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const through = await f.store.events.cursor(organizationId, agentId);
    const input = await reviewInput(f);
    expect(input).toContain("OWNER_REQUEST");
    expect(input).toContain("KEPT_TEXT");
    expect(input).toContain("Search the workspace");
    expect(input).not.toContain("987654");
    expect(input).not.toContain("turn_started");
    expect(input).not.toContain("tool_completed");
    expect(input).not.toContain("reminder&gt;");
    await commitReview(f);
    expect(
      Number((await f.store.memoryReflections.get(organizationId, agentId))?.through),
    ).toBeGreaterThanOrEqual(Number(through));
  } finally {
    await f.close();
  }
});

test("a review summarizes tool calls by final title and joins text that tools interrupted", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message();
    const call = async (itemId: string, title: string, detailed?: string) => {
      await f.emit(first.turnId, { type: "item.started", itemId, itemType: "tool", title });
      if (detailed)
        await f.emit(first.turnId, {
          type: "item.updated",
          itemId,
          itemType: "tool",
          title: detailed,
        });
    };
    await call("read-1", "Read", "Read · alpha.ts");
    await call("read-2", "Read", "Read · beta.ts");
    await f.emit(first.turnId, { type: "text", text: "Tests are" });
    await call("run-1", "Run", "Run · bun run test");
    await f.emit(first.turnId, { type: "item.completed", itemId: "run-1", status: "failed" });
    await f.emit(first.turnId, { type: "text", text: " failing in beta." });
    // Text without a reply gets one nudge; the second end finishes the turn.
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const input = await reviewInput(f);
    expect(input).toContain("tools: Read ×2 (alpha.ts, beta.ts), Run (bun run test)");
    expect(input).toContain("failed: Run · bun run test");
    expect(input).toContain('text: "Tests are failing in beta."');
    expect(input).not.toContain('tool: "Read"');
  } finally {
    await f.close();
  }
});

test("a review shows the text of what the agent replied", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message();
    const messageId = crypto.randomUUID();
    await f.runtime.observeToolCall(
      {
        tool: "reply",
        organizationId,
        agentId,
        turn: { turnId: first.turnId, attempt: 1 },
        input: { requestId: "r", body: "REPLY_BODY: the PR is open." },
      },
      {
        success: true,
        data: {
          messageId,
          conversationId: first.conversationId,
          threadId: first.messageId,
          questionId: null,
          createdAt: new Date().toISOString(),
        },
      },
    );
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const input = await reviewInput(f);
    expect(input).toContain(`replied: message ${messageId}: "REPLY_BODY: the PR is open."`);
  } finally {
    await f.close();
  }
});

test("a late event of an earlier turn names its turn without repeating either turn's input", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message({ body: "ALPHA_BODY" });
    await f.emit(first.turnId, { type: "text", text: "ALPHA_TEXT" });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const second = await f.message({ body: "BETA_BODY" });
    await f.emit(second.turnId, { type: "text", text: "BETA_ONE" });
    await f.store.events.append(
      organizationId,
      { turnId: first.turnId, attempt: 1 },
      [{ kind: "note", data: { text: "LATE_NOTE" } }],
      f.now(),
    );
    await f.emit(second.turnId, { type: "text", text: "BETA_TWO" });
    await f.emit(second.turnId, { type: "turn.completed", result: { status: "completed" } });
    await f.emit(second.turnId, { type: "turn.completed", result: { status: "completed" } });
    const input = await reviewInput(f);
    expect(occurrences(input, "ALPHA_BODY")).toBe(1);
    expect(occurrences(input, "BETA_BODY")).toBe(1);
    const betaOne = input.indexOf("BETA_ONE");
    const late = input.indexOf("LATE_NOTE");
    const betaTwo = input.indexOf("BETA_TWO");
    expect(betaOne).toBeGreaterThan(-1);
    expect(late).toBeGreaterThan(betaOne);
    expect(betaTwo).toBeGreaterThan(late);
    expect(input.lastIndexOf(first.turnId, late)).toBeGreaterThan(betaOne);
    expect(input.lastIndexOf(second.turnId, betaTwo)).toBeGreaterThan(late);
  } finally {
    await f.close();
  }
});

test("an attempt with only bookkeeping events still shows its input and is a valid source", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const silent = {
      turnId: crypto.randomUUID(),
      attempt: 1,
      sessionId: crypto.randomUUID(),
      userAgentId: agentId,
      epoch: 0,
      envelope:
        '<turn time="2026-01-01T00:00:00.000Z" session="subscription" kind="unattended" attempt="1">\n<item id="i" source="subscription_event">ONLY_NOISE_ITEM</item>\n</turn>',
      prefixHash: "",
      memoryCursor: null,
    };
    await f.store.turnRuns.begin(organizationId, silent, f.now());
    await f.store.events.append(
      organizationId,
      silent,
      [{ kind: "usage", data: { usage: { contextUsed: 1 } } }],
      f.now(),
    );
    const first = await f.message();
    await f.completeWithReply(first.turnId);
    const input = await reviewInput(f);
    expect(occurrences(input, "ONLY_NOISE_ITEM")).toBe(1);
    const review = keeper(f);
    const result = await f.runtime.handleLocalTool({
      organizationId,
      agentId,
      sessionId: review.session.id,
      turn: { turnId: review.turn.id, attempt: review.turn.attempt },
      tool: "update_memory",
      input: {
        operations: [
          {
            op: "add",
            scope: { kind: "notes" },
            text: "Learned from the silent attempt.",
            sources: [{ kind: "turn", id: silent.turnId }],
          },
        ],
      },
    });
    expect(result.success).toBe(true);
  } finally {
    await f.close();
  }
});

test("a single oversized transcript event is reviewed intact rather than discarded", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message();
    const text = `OVERSIZED_START${"x".repeat(reflectionTranscriptChars)}OVERSIZED_END`;
    await f.emit(first.turnId, { type: "text", text });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const through = await f.store.events.cursor(organizationId, agentId);
    await f.advance(reflectionIdleMs);
    let occurrences = 0;
    for (let index = 0; index < 4; index++) {
      await f.tick();
      const review = keeper(f);
      if (f.turnCommand(review.turn.id).input.text.includes(text)) occurrences++;
      await commitReview(f);
      const checkpoint = await f.store.memoryReflections.get(organizationId, agentId);
      if (Number(checkpoint?.through) >= Number(through)) break;
      await f.advance(reflectionCheckMs);
    }
    expect(occurrences).toBe(1);
    expect(
      Number((await f.store.memoryReflections.get(organizationId, agentId))?.through),
    ).toBeGreaterThanOrEqual(Number(through));
  } finally {
    await f.close();
  }
});

test("a continued background attempt does not replay its already reviewed oversized opening", async () => {
  const metrics: AgentMetric[] = [];
  const f = await runtimeFixture({ recordAgentMetric: (sample) => metrics.push(sample) });
  try {
    await f.runtime.start();
    const session = f.control.session("subscription", crypto.randomUUID());
    const turn = f.control.queueTurn({
      session,
      items: [
        f.control.item(
          session.id,
          {
            source: "subscription_event",
            subscriptionId: crypto.randomUUID(),
            activityIds: [],
            messageIds: [],
            more: 0,
          },
          `LARGE_OPENING${"x".repeat(reflectionTranscriptChars)}`,
        ),
      ],
    });
    await f.runtime.sync();
    await f.settle();
    await f.emit(turn.turn.id, { type: "text", text: "BACKGROUND_WORK" });
    await f.store.events.append(
      organizationId,
      { turnId: turn.turn.id, attempt: 1 },
      [
        {
          kind: "output",
          data: {
            kind: "record",
            entityType: "task",
            id: "KEPT_RECORD",
            createdAt: new Date(f.now()).toISOString(),
          },
        },
      ],
      f.now(),
    );
    await f.emit(turn.turn.id, { type: "turn.completed", result: { status: "completed" } });
    const owner = await f.message({ body: "KEPT_OWNER" });
    await f.completeWithReply(owner.turnId);
    expect(await reviewInput(f)).toContain("LARGE_OPENING");
    await commitReview(f);
    await f.restart();
    await f.advance(reflectionCheckMs);
    await f.tick();
    const text = f.turnCommand(keeper(f).turn.id).input.text;
    expect(text).toContain("KEPT_RECORD");
    expect(text).toContain("KEPT_OWNER");
    expect(text).not.toContain("LARGE_OPENING");
    const evidence = metrics.filter((sample) => sample.kind === "evidence");
    expect(evidence).toHaveLength(2);
    expect(evidence[0]!.removedChars).toBe(0);
    expect(evidence[1]!.removedChars).toBeGreaterThan(reflectionTranscriptChars);
    expect(evidence[1]!.transcriptChars).toBeGreaterThan(0);
    expect(text.split("Transcript:\n\n")[1]!.length).toBeGreaterThanOrEqual(
      evidence[1]!.transcriptChars,
    );
    await commitReview(f);
  } finally {
    await f.close();
  }
});
