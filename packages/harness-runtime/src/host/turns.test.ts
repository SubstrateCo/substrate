import type { HarnessAgent } from "@substrate/contracts/harness-runtime";

import { createTurnController } from "./turns.ts";
import type { LiveSession, LiveTurn } from "./types.ts";
import { expect, test } from "bun:test";
import { Deferred, Effect, Exit, Scope } from "effect";

test("forcing a turn does not signal drained before terminal emission and cleanup", async () => {
  const scope = Scope.makeUnsafe();
  const nativeStarted = Deferred.makeUnsafe<void>();
  const release = Deferred.makeUnsafe<void>();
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
    credentials: await Effect.runPromise(Scope.fork(scope)),
    mcpCredentials: await Effect.runPromise(Scope.fork(scope)),
    mcpConnectionIds: [],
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
      turn: () =>
        Deferred.succeed(nativeStarted, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(Deferred.await(release)),
        ),
      interrupt: () => Effect.succeed({}),
      respond: () => Effect.void,
      disconnect: () => Effect.void,
    },
    epoch: 0,
    mcpServers: "[]",
    idleSince: 0,
    folder: "",
    prefixFile: "",
  };
  const events: string[] = [];
  let started: LiveTurn | undefined;
  const controller = createTurnController({
    clock: { now: () => 42, later: () => () => {} },
    emit: (_scope, event, turn) => {
      events.push(event.type);
      if (event.type === "turn.started" && turn) {
        started = turn;
      }
    },
    onDrained: () => Effect.void,
  });
  try {
    await Effect.runPromise(
      controller.start(live, {
        type: "turn",
        organizationId: "org-a",
        sessionId: "session-a",
        turnId: "turn-a",
        generation: 1,
        mode: "interactive",
        input: { inputIds: [], text: "Hello" },
        context: null,
      }),
    );
    const turn = started!;
    await Effect.runPromise(Deferred.await(nativeStarted));
    turn.force({ status: "interrupted" });
    expect(Effect.runSync(Deferred.isDone(turn.settled))).toBe(false);
    expect(events).toEqual(["turn.started"]);
    await Effect.runPromise(Deferred.succeed(release, undefined));
    await Effect.runPromise(Deferred.await(turn.settled));
    expect(events).toEqual(["turn.started", "turn.completed"]);
    expect(live.turn).toBeUndefined();
    expect(live.state).toBe("idle");
    expect(live.diagnostics.turnId).toBeNull();
  } finally {
    await Effect.runPromise(Deferred.succeed(release, undefined));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
});
