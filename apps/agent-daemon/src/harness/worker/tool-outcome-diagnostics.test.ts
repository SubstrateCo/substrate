import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import { createToolOutcomeDiagnostics } from "./tool-outcome-diagnostics.ts";
import { expect, test } from "bun:test";

function fixture() {
  const entries: { event: string; fields: Parameters<DiagnosticLog>[1] }[] = [];
  const records: typeof entries = [];
  const diagnostics = createToolOutcomeDiagnostics((event, fields) => {
    records.push({ event, fields });
    if (event === "harness.turn.tool-outcomes") entries.push({ event, fields });
  });
  const identity = { organizationId: "org", sessionId: "session", turnId: "turn" };
  const observe = (body: HarnessEventBody, id = identity) =>
    diagnostics.observe({ ...id, timestamp: 0, generation: 0, ...body });
  observe({ type: "turn.started" });
  return { entries, records, diagnostics, observe, identity };
}

test("tool outcomes exclude host operations and their completions from native counts", () => {
  const f = fixture();
  for (const status of ["completed", "failed", "cancelled"] as const) {
    f.observe({
      type: "item.started",
      itemId: status,
      itemType: "tool",
      title: "Host operation",
      hostTool: true,
    });
    f.observe({ type: "item.completed", itemId: status, status });
  }
  f.observe({
    type: "item.started",
    itemId: "pending",
    itemType: "tool",
    title: "Pending host operation",
    hostTool: true,
  });
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, tool: "list_tasks" });
  f.observe({ type: "item.started", itemId: "native", itemType: "execute", title: "Native tool" });
  f.observe({ type: "item.completed", itemId: "native", status: "completed" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries[0]?.fields).toMatchObject({
    nativeCompleted: 1,
    nativeFailed: 0,
    nativeCancelled: 0,
    nativeUnknown: 0,
    applicationSucceeded: 1,
  });
});

test("tool outcomes persist only aggregate success counts, while forwarding other diagnostics", () => {
  const f = fixture();
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, tool: "synthetic-private-tool" });
  f.diagnostics.record("acp.operation.completed", { operation: "prompt" });
  f.diagnostics.record("mcp.tool.rejected", { ...f.identity, code: "INVALID_INPUT" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.records.map((record) => record.event)).toEqual([
    "acp.operation.completed",
    "mcp.tool.rejected",
    "harness.turn.tool-outcomes",
  ]);
  expect(f.entries[0]?.fields).toMatchObject({
    applicationSucceeded: 1,
    applicationValidationFailed: 1,
  });
  expect(JSON.stringify(f.records)).not.toContain("synthetic-private-tool");
  f.diagnostics.record("mcp.tool.succeeded", { tool: "success-without-turn" });
  expect(f.records).toHaveLength(3);
});

test("tool outcomes do not parse unrelated diagnostic fields", () => {
  const f = fixture();
  let identityReads = 0;
  const fields = {
    get organizationId() {
      identityReads++;
      return "org";
    },
  };
  f.diagnostics.record("acp.operation.completed", fields);
  expect(identityReads).toBe(0);
  expect(f.records[0]?.event).toBe("acp.operation.completed");
});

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
  f.diagnostics.record("mcp.tool.output-failed", { ...f.identity, code: "unsafe-path" });
  f.diagnostics.record("mcp.tool.succeeded", { ...f.identity, tool: "list_projects" });
  f.observe({ type: "item.completed", itemId: "wrapper", status: "completed" });
  f.observe({ type: "item.completed", itemId: "wrapper", status: "completed" });
  f.observe({ type: "turn.completed", result: { status: "completed" } });
  expect(f.entries[0]?.fields).toMatchObject({
    nativeCompleted: 1,
    applicationSucceeded: 2,
    applicationUnavailable: 0,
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

test("closing a session releases all its turns and preserves other sessions and organizations", () => {
  const f = fixture();
  const otherSession = { ...f.identity, sessionId: "other-session" };
  const otherOrg = { ...f.identity, organizationId: "other-org" };
  const turns = [otherSession, { ...f.identity, turnId: "second-turn" }, otherOrg];
  for (const id of turns) f.observe({ type: "turn.started" }, id);
  f.observe({ type: "session.closed", reason: "closed" });
  for (const id of [f.identity, ...turns])
    f.observe({ type: "turn.completed", result: { status: "completed" } }, id);
  expect(f.entries.map((entry) => entry.fields)).toEqual([
    expect.objectContaining(otherSession),
    expect.objectContaining(otherOrg),
  ]);
});
