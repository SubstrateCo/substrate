import type { HarnessEvent } from "@substrate/contracts/harness-runtime";

import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../acp/connection/diagnostics.ts";
import type { EmitHostEvent, HostClock } from "./types.ts";

export function createHostEvents(clock: HostClock, log?: AcpDiagnosticLog) {
  const listeners = new Set<(event: HarnessEvent) => void>();
  const write = diagnosticLog(log);
  const emit: EmitHostEvent = (scope, body, turn) => {
    const event: HarnessEvent = {
      ...body,
      ...scope,
      turnId: turn?.turnId ?? null,
      generation: turn?.generation ?? null,
      timestamp: clock.now(),
    };
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (error) {
        // A subscriber must not prevent terminal cleanup or delivery to other subscribers.
        write("harness.event.subscriber-failed", {
          ...scope,
          level: "error",
          eventType: body.type,
          turnId: event.turnId,
          generation: event.generation,
          ...diagnosticError(error),
        });
      }
    }
  };
  return {
    emit,
    subscribe(listener: (event: HarnessEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear() {
      listeners.clear();
    },
  };
}
