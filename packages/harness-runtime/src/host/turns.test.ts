import type { HarnessAgent, TurnResult } from "@substrate/contracts/harness-runtime";

import { createTurnController } from "./turns.ts";
import type { LiveSession, LiveTurn } from "./types.ts";
import { expect, test } from "bun:test";
import { Deferred, Effect, Exit, Scope } from "effect";

test("forcing a turn does not signal drained before terminal emission and cleanup", async () => {
  const scope = Scope.makeUnsafe();
  const capabilities = {
    steer: false,
    steerEvidence: false,
    compact: false,
    usage: false,
    noAskProfile: true,
    interruptReceipt: false,
  };
  const agent: HarnessAgent = {
    id: "agent-a",
    harness: "codex",
    enabled: true,
    instructions: "",
    managedSkills: [],
    tools: null,
  };
  const live: LiveSession = {
    state: "idle",
    scope,
    diagnostics: {},
    log: () => {},
    ref: {
      id: "session-a",
      organizationId: "org-a",
      agentId: agent.id,
      harness: "codex",
      nativeSessionId: "native-a",
      folder: "main",
      capabilities,
      resumed: false,
    },
    agent,
    adapter: {
      capabilities,
      nativeSessionId: "native-a",
      turn: () => new Promise<TurnResult>(() => {}),
      interrupt: async () => ({}),
      respond: async () => {},
      disconnect: async () => {},
    },
    epoch: 0,
    mcpServers: "[]",
    idleSince: 0,
    folder: "",
    prefixFile: "",
  };
  const events: string[] = [];
  let drainedAtForce: boolean | undefined;
  let started: LiveTurn | undefined;
  const controller = createTurnController({
    clock: { now: () => 42, later: () => () => {} },
    emit: (_scope, event, turn) => {
      events.push(event.type);
      if (event.type === "turn.started" && turn) {
        started = turn;
        turn.force({ status: "interrupted" });
        drainedAtForce = Effect.runSync(Deferred.isDone(turn.settled));
      }
    },
    onDrained: () => undefined,
  });
  try {
    controller.start(live, {
      type: "turn",
      organizationId: "org-a",
      sessionId: "session-a",
      turnId: "turn-a",
      generation: 1,
      mode: "interactive",
      input: { inputIds: [], text: "Hello" },
      context: null,
    });
    const turn = started!;
    await Effect.runPromise(Deferred.await(turn.settled));
    expect(drainedAtForce).toBe(false);
    expect(events).toEqual(["turn.started", "turn.completed"]);
    expect(live.turn).toBeUndefined();
    expect(live.state).toBe("idle");
    expect(live.diagnostics.turnId).toBeNull();
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
});
