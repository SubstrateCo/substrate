import type { HarnessEvent } from "@substrate/contracts/harness-runtime";

import type { DiagnosticLog } from "../../app/diagnostic-log.ts";
import { z } from "zod";

type Fields = Parameters<DiagnosticLog>[1];
type Outcome =
  | "succeeded"
  | "approvalPending"
  | "permissionRefused"
  | "validationFailed"
  | "transientFailed"
  | "rejected"
  | "unavailable";

const operationLog = z.object({
  event: z.enum(["mcp.tool.succeeded", "mcp.tool.rejected", "mcp.tool.failed"]),
  organizationId: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  code: z.string().optional().catch(undefined),
});
const operationEvents = new Set<string>(operationLog.shape.event.options);

const codeOutcomes = new Map<string, Outcome>([
  ["APPROVAL_PENDING", "approvalPending"],
  ["FORBIDDEN", "permissionRefused"],
  ["UNAUTHENTICATED", "permissionRefused"],
  ["APP_DISABLED", "permissionRefused"],
  ["BILLING_REQUIRED", "permissionRefused"],
  ["WORKSPACE_CHANGED", "permissionRefused"],
  ["DECLINED", "permissionRefused"],
  ["INVALID_INPUT", "validationFailed"],
  ["PAYLOAD_TOO_LARGE", "validationFailed"],
  ["RATE_LIMITED", "transientFailed"],
  ["SERVICE_UNAVAILABLE", "transientFailed"],
]);

function outcome(event: z.output<typeof operationLog>["event"], code: string | undefined): Outcome {
  if (event === "mcp.tool.succeeded") return "succeeded";
  return codeOutcomes.get(code ?? "") ?? (event === "mcp.tool.failed" ? "unavailable" : "rejected");
}

function counts() {
  return {
    succeeded: 0,
    approvalPending: 0,
    permissionRefused: 0,
    validationFailed: 0,
    transientFailed: 0,
    rejected: 0,
    unavailable: 0,
  };
}

/** Correlate existing redacted operation logs with native events, never their text or outputs. */
export function createToolOutcomeDiagnostics(log: DiagnosticLog) {
  const turns = new Map<
    string,
    {
      organizationId: string;
      sessionId: string;
      operations: ReturnType<typeof counts>;
      native: Map<string, string>;
      hostItems: Set<string>;
    }
  >();
  const key = (organizationId: string, sessionId: string, turnId: string) =>
    JSON.stringify([organizationId, sessionId, turnId]);
  return {
    record(event: string, fields: Fields = {}) {
      // Successful calls remain in memory only; the disk log keeps just their turn totals.
      if (event !== "mcp.tool.succeeded") log(event, fields);
      if (!operationEvents.has(event)) return;
      const parsed = operationLog.safeParse({ ...fields, event });
      if (!parsed.success) return;
      const { organizationId, sessionId, turnId, code } = parsed.data;
      const result = outcome(parsed.data.event, code);
      const turn = turns.get(key(organizationId, sessionId, turnId));
      if (turn) turn.operations[result]++;
    },
    observe(event: HarnessEvent) {
      if (event.type === "session.closed") {
        for (const [id, turn] of turns) {
          if (turn.organizationId === event.organizationId && turn.sessionId === event.sessionId)
            turns.delete(id);
        }
        return;
      }
      if (event.turnId === null) return;
      const id = key(event.organizationId, event.sessionId, event.turnId);
      if (event.type === "turn.started") {
        turns.set(id, {
          organizationId: event.organizationId,
          sessionId: event.sessionId,
          operations: counts(),
          native: new Map<string, string>(),
          hostItems: new Set<string>(),
        });
        return;
      }
      const turn = turns.get(id);
      if (!turn) return;
      if (event.type === "item.started") {
        if (event.hostTool === true) {
          turn.hostItems.add(event.itemId);
          turn.native.delete(event.itemId);
        } else if (!turn.hostItems.has(event.itemId)) turn.native.set(event.itemId, "unknown");
      } else if (event.type === "item.completed") {
        if (!turn.hostItems.has(event.itemId)) turn.native.set(event.itemId, event.status);
      } else if (event.type === "turn.completed") {
        turns.delete(id);
        const native = [...turn.native.values()];
        const operations = turn.operations;
        log("harness.turn.tool-outcomes", {
          organizationId: event.organizationId,
          sessionId: event.sessionId,
          turnId: event.turnId,
          generation: event.generation,
          // Native wrappers and provider operations are separate populations, not additive.
          correlation: "turn-only",
          nativeCompleted: native.filter((status) => status === "completed").length,
          nativeFailed: native.filter((status) => status === "failed").length,
          nativeCancelled: native.filter((status) => status === "cancelled").length,
          nativeUnknown: native.filter((status) => status === "unknown").length,
          applicationSucceeded: operations.succeeded,
          applicationApprovalPending: operations.approvalPending,
          applicationPermissionRefused: operations.permissionRefused,
          applicationValidationFailed: operations.validationFailed,
          applicationTransientFailed: operations.transientFailed,
          applicationRejected: operations.rejected,
          applicationUnavailable: operations.unavailable,
          applicationOutcomeCoverage: Object.values(operations).some((count) => count > 0)
            ? "observed-operations"
            : "unknown",
        });
      }
    },
  };
}
