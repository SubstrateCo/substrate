import { AsyncLocalStorage } from "node:async_hooks";
import { tracingChannel } from "node:diagnostics_channel";

export interface DatabaseMeasurement {
  statements: number;
  durationMs: number;
}

interface MeasurementScope extends DatabaseMeasurement {
  closed: boolean;
}

// postgres.js 4 emits one trace per executed query, including transaction control.
// It does not emit traces for query construction. A simple-protocol SQL batch or
// an internal retry is still one query, not a count of its individual statements.
interface QueryTrace {
  sent: number | null;
  complete: number | null;
}

const scopes = new AsyncLocalStorage<MeasurementScope>();
const queries = new WeakMap<object, MeasurementScope>();
let subscribed = false;

function subscribe() {
  if (subscribed) return;
  subscribed = true;
  const channel = tracingChannel("postgres:query");
  channel.start.subscribe((message) => {
    // SAFETY: postgres.js 4 publishes a query diagnostics object on this channel.
    const trace = message as QueryTrace;
    const scope = scopes.getStore();
    if (scope && !scope.closed) queries.set(trace, scope);
  });
  channel.asyncEnd.subscribe((message) => {
    // SAFETY: These fields are the postgres.js 4 query diagnostics contract.
    const trace = message as QueryTrace;
    const scope = queries.get(trace);
    queries.delete(trace);
    if (!scope || scope.closed) return;
    if (trace.sent === null || trace.complete === null) return;
    scope.statements++;
    // Client-observed send-to-completion time; includes network and result
    // decoding, excludes the pool queue, and is summed across parallel queries.
    scope.durationMs += trace.complete - trace.sent;
  });
}

export async function measureDatabaseWork<T>(operation: () => Promise<T>) {
  subscribe();
  const scope: MeasurementScope = { statements: 0, durationMs: 0, closed: false };
  return scopes.run(scope, async () => {
    try {
      const result = await operation();
      return {
        result,
        statements: scope.statements,
        durationMs: scope.durationMs,
      };
    } finally {
      // Work detached from the request must not change its completed measurement.
      scope.closed = true;
    }
  });
}
