import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import type { DiagnosticLog } from "../../app/diagnostic-log.ts";
import { createToolOutcomeDiagnostics } from "./tool-outcome-diagnostics.ts";
import { expect, test } from "bun:test";

function fixture() {
  const entries: { event: string; fields: Parameters<DiagnosticLog>[1] }[] = [];
  const diagnostics = createToolOutcomeDiagnostics((event, fields) =>
    entries.push({ event, fields }),
  );
  const identity = { organizationId: "org", sessionId: "session", turnId: "turn" };
  const observe = (body: HarnessEventBody) =>
    diagnostics.observe({ ...identity, timestamp: 0, generation: 0, ...body });
  observe({ type: "turn.started" });
  return { entries, diagnostics, observe, identity };
}

test("tool outcomes retain native completion beside an inner application rejection", () => {
  const f = fixture();
  f.observe({ type: "item.started", itemId: "wrapper", itemType: "tool", title: "private title" });
  f.diagnostics.record("mcp.tool.rejected", {
    ...f.identity,
    tool: "create_task",
    code: "INVALID_INPUT",
    error: "synthetic-private-content",
  });
  f.observe({ type: "item.completed", itemId: "wrapper", status: "completed" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries).toHaveLength(1);
  expect(f.entries[0]).toMatchObject({
    event: "harness.turn.tool-outcomes",
    fields: {
      ...f.identity,
      correlation: "turn-only",
      nativeCompleted: 1,
      nativeFailed: 0,
      applicationValidationFailed: 1,
      applicationSucceeded: 0,
    },
  });
  expect(JSON.stringify(f.entries)).not.toContain("private");
});

test("tool outcomes count inner operations separately from a multi-call native wrapper", () => {
  const f = fixture();
  f.observe({ type: "item.started", itemId: "wrapper", itemType: "tool", title: "Code Mode" });
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, tool: "list_tasks" });
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, tool: "list_projects" });
  f.observe({ type: "item.completed", itemId: "wrapper", status: "completed" });
  f.observe({ type: "item.completed", itemId: "wrapper", status: "completed" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries[0]?.fields).toMatchObject({
    nativeCompleted: 1,
    applicationSucceeded: 2,
    applicationValidationFailed: 0,
    applicationOutcomeCoverage: "observed-operations",
  });
});

test("tool outcomes keep pending approvals, refusals, validation and transient errors distinct", () => {
  const f = fixture();
  for (const code of [
    "APPROVAL_PENDING",
    "FORBIDDEN",
    "INVALID_INPUT",
    "SERVICE_UNAVAILABLE",
    "NEW_CODE",
  ])
    f.diagnostics.record("mcp.tool.rejected", { ...f.identity, code });
  f.diagnostics.record("mcp.tool.failed", { ...f.identity, code: "unknown" });
  // Unrelated sessions and turns must not contribute.
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, organizationId: "another-org" });
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, turnId: "another-turn" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries[0]?.fields).toMatchObject({
    applicationApprovalPending: 1,
    applicationPermissionRefused: 1,
    applicationValidationFailed: 1,
    applicationTransientFailed: 1,
    applicationRejected: 1,
    applicationUnavailable: 1,
    applicationSucceeded: 0,
  });
});

test("tool outcomes report unknown native and unavailable application coverage without parsing shell output", () => {
  const f = fixture();
  f.observe({ type: "item.started", itemId: "shell", itemType: "execute", title: "shell" });
  f.observe({
    type: "item.updated",
    itemId: "shell",
    itemType: "execute",
    title: "shell",
    summary: "exit 1 INVALID_INPUT synthetic-private-content",
  });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries[0]?.fields).toMatchObject({
    nativeUnknown: 1,
    applicationValidationFailed: 0,
    applicationOutcomeCoverage: "unknown",
  });
  expect(JSON.stringify(f.entries)).not.toContain("synthetic-private-content");
});

test("tool outcomes release completed and closed turns", () => {
  const f = fixture();
  f.observe({ type: "session.closed", reason: "closed" });
  f.diagnostics.record("mcp.tool.succeeded", f.identity);
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries).toEqual([]);
  f.observe({ type: "turn.started" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries).toHaveLength(1);
});
