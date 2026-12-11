import type { HarnessEvent, TurnResult } from "@substrate/contracts/harness-runtime";

import type { AcpDiagnosticFields } from "../acp/connection/diagnostics.ts";
import { createHostEvents } from "./events.ts";
import { expect, test } from "bun:test";
import { Deferred, Effect } from "effect";

test("a failed subscriber cannot block terminal events or other subscribers", () => {
  const diagnostics: AcpDiagnosticFields[] = [];
  const events = createHostEvents({ now: () => 42, later: () => () => {} }, (_event, fields) =>
    diagnostics.push(fields),
  );
  const received: HarnessEvent[] = [];
  events.subscribe(() => {
    throw new Error("subscriber failed");
  });
  const unsubscribe = events.subscribe((event) => received.push(event));
  const scope = { organizationId: "org-a", sessionId: "session-a" };
  const settled = Deferred.makeUnsafe<TurnResult>();
  Deferred.doneUnsafe(settled, Effect.succeed({ status: "interrupted" }));
  const turn = { turnId: "turn-a", generation: 3, settled, force: () => {} };
  events.emit(scope, { type: "turn.completed", result: { status: "interrupted" } }, turn);
  events.emit(scope, { type: "session.closed", reason: "closed" });
  expect(received).toEqual([
    {
      ...scope,
      type: "turn.completed",
      result: { status: "interrupted" },
      turnId: "turn-a",
      generation: 3,
      timestamp: 42,
    },
    {
      ...scope,
      type: "session.closed",
      reason: "closed",
      turnId: null,
      generation: null,
      timestamp: 42,
    },
  ]);
  unsubscribe();
  events.emit(scope, { type: "session.closed", reason: "idle" });
  expect(received).toHaveLength(2);
  expect(diagnostics[0]).toMatchObject({
    eventType: "turn.completed",
    sessionId: scope.sessionId,
    turnId: turn.turnId,
    code: "unknown",
  });
  expect(JSON.stringify(diagnostics)).not.toContain("subscriber failed");
});
