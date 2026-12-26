import { HarnessError } from "../../errors.ts";
import { runLifecycle, nativeCall } from "../../native.ts";
import { diagnosticLog, logOperation, type AcpDiagnosticFields } from "./diagnostics.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { ok, rejects } from "node:assert/strict";

test("operation failures retain context and codes without native error content", async () => {
  const entries: { event: string; fields: AcpDiagnosticFields }[] = [];
  const log = diagnosticLog((event, fields) => entries.push({ event, fields }), {
    harness: "claude",
    model: "test-model",
  });
  const error = new HarnessError("native-auth-required", "secret-token private-prompt", {
    cause: Object.assign(new Error("private native error"), { code: -32000 }),
  });
  await rejects(
    runLifecycle(logOperation(log, "authenticate", () => nativeCall(() => Promise.reject(error)))),
    error,
  );
  const operationId = entries[0]?.fields.operationId;
  ok(operationId);
  expect(entries).toEqual([
    {
      event: "acp.operation.started",
      fields: {
        harness: "claude",
        model: "test-model",
        level: "info",
        operation: "authenticate",
        operationId: expect.any(String),
      },
    },
    {
      event: "acp.operation.failed",
      fields: {
        harness: "claude",
        model: "test-model",
        level: "error",
        operation: "authenticate",
        code: "native-auth-required",
        causeCode: -32000,
        operationId,
        ms: expect.any(Number),
      },
    },
  ]);
  const serialized = JSON.stringify(entries);
  expect(serialized).not.toContain("secret-token");
  expect(serialized).not.toContain("private-prompt");
});

test("logging failures do not prevent successful ACP operations", async () => {
  const log = diagnosticLog(() => {
    throw new Error("disk full");
  });
  expect(
    await runLifecycle(logOperation(log, "prompt", () => Effect.succeed("private reply"))),
  ).toBe("private reply");
});

test("logging failures do not replace the original ACP failure", async () => {
  const log = diagnosticLog(() => {
    throw new Error("disk full");
  });
  const failure = new HarnessError("native-request", "Agent unavailable");
  const result = await runLifecycle(
    logOperation(log, "prompt", () => nativeCall(() => Promise.reject(failure))),
  ).catch((error: Error) => error);
  expect(result).toBe(failure);
});

test("auth status is recorded without logging arbitrary operation results", async () => {
  const entries: AcpDiagnosticFields[] = [];
  const log = diagnosticLog((_event, fields) => entries.push(fields), { harness: "codex" });
  await runLifecycle(
    logOperation(log, "authStatus", () =>
      Effect.succeed({
        state: "unauthenticated",
        accounts: [{ label: "Private account", email: "private@example.com" }],
      }),
    ),
  );
  await runLifecycle(logOperation(log, "prompt", () => Effect.succeed("private reply")));
  expect(entries[1]).toMatchObject({
    operation: "authStatus",
    status: "unauthenticated",
    level: "warn",
  });
  const serialized = JSON.stringify(entries);
  expect(serialized).not.toContain("private reply");
  expect(serialized).not.toContain("private@example.com");
  expect(serialized).not.toContain("Private account");
  expect(entries.every((entry) => entry.harness === "codex" && !("model" in entry))).toBe(true);
});
