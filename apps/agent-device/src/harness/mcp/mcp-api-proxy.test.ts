import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import { mcpCall } from "@substrate/contracts/agent-tools/tools";
import type { ProposalOutcome } from "@substrate/contracts/agent-work";
import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { createHarnessProcess } from "../../worker/harness-process.ts";
import { createMcpApiProxy, type ApprovalWaiter } from "./mcp-api-proxy.ts";
import { approvalPollMs, approvalWaitMs, workspaceRequestTimeoutMs } from "./request-limits.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { EventEmitter } from "node:events";

const projects: WorkspaceApiRequest = {
  tool: "list_projects",
  organizationId: "org-a",
  agentId: "ad4f709e-b80e-40f5-80ee-588e1db066e5",
  turn: {
    turnId: "0d6f4c3e-8b4f-4c39-9d7e-3f1c2a5b6e71",
    attempt: 1,
  },
  input: {},
};
const createProject: WorkspaceApiRequest = {
  ...projects,
  tool: "create_tasks",
  input: {
    requestId: crypto.randomUUID(),
    records: [{ projectId: crypto.randomUUID(), title: "Launch" }],
  },
};

const workspaceDenied: WorkspaceApiResult = {
  success: false,
  error: {
    code: "WORKSPACE_CHANGED",
    message: "Your active workspace changed. Reload this page to continue.",
  },
};

function fixture() {
  let organizationId = "org-a";
  let active = true;
  let afterRequest = () => {};
  let apiResult: WorkspaceApiResult = { success: true, data: ["project"] };
  const requests: { url: string; init: RequestInit }[] = [];
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => active,
    onResult: () => {},
    fetchAPI: async (url, init) => {
      requests.push({ url, init });
      const body = mcpCall.parse(await new Response(init.body).json());
      const result = body.organizationId === organizationId ? apiResult : workspaceDenied;
      afterRequest();
      return Response.json(result);
    },
  });
  return {
    proxy,
    requests,
    switchWorkspace: () => {
      organizationId = "org-b";
    },
    disconnect: () => {
      active = false;
    },
    afterRequest: (callback: () => void) => {
      afterRequest = callback;
    },
    setResult: (result: WorkspaceApiResult) => {
      apiResult = result;
    },
  };
}

test("a call after a workspace switch tells the agent to start a new run", async () => {
  const f = fixture();
  expect(await f.proxy(projects)).toEqual({ success: true, data: ["project"] });
  expect(new Headers(f.requests[0]?.init.headers).get(apiProtocolHeader)).toBe(String(apiProtocol));
  f.switchWorkspace();
  expect(await f.proxy(projects)).toEqual({
    success: false,
    error: {
      code: "FORBIDDEN",
      message: "Workspace changed. Start a new agent run in this workspace.",
    },
  });
  expect(f.requests.map(({ url }) => url)).toEqual([
    "https://api.example.com/api/v1/mcp/call",
    "https://api.example.com/api/v1/mcp/call",
  ]);
});

test("worker IPC calls without a turn context are rejected before the network", async () => {
  const f = fixture();
  const { turn: _turn, ...withoutTurn } = projects;
  const response = Promise.withResolvers<unknown>();
  class Child extends EventEmitter {
    postMessage(message: { apiResponse?: number }) {
      if (message.apiResponse !== undefined) response.resolve(message);
    }
    kill() {
      this.emit("exit", 0);
    }
  }
  const child = new Child();
  const worker = createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    () => {},
    f.proxy,
    async () => ({ success: true, data: {} }),
  );
  try {
    child.emit("message", { id: 1, result: undefined });
    child.emit("message", { id: 2, api: withoutTurn });
    expect(await response.promise).toEqual({
      apiResponse: 2,
      error: expect.stringContaining("turn"),
    });
    expect(f.requests).toEqual([]);
  } finally {
    const closing = worker.dispose();
    child.kill();
    await closing;
  }
});

test("mutations use the agent endpoint with lease-bound scope and the turn context", async () => {
  const f = fixture();
  await f.proxy(createProject);
  expect(f.requests[0]?.url).toBe("https://api.example.com/api/v1/mcp/call");
  expect(f.requests[0]?.init.method).toBe("POST");
  expect(await new Response(f.requests[0]?.init.body).json()).toEqual({
    ...createProject,
  });
});

test("callers cannot select an organization in tool input", async () => {
  const f = fixture();
  await rejects(f.proxy({ ...projects, input: { organizationId: "org-b" } }), Error);
  expect(f.requests).toEqual([]);
});

test("a disconnected worker generation cannot call the server", async () => {
  const f = fixture();
  f.disconnect();
  await rejects(f.proxy(projects), Error);
  expect(f.requests).toEqual([]);
});

test("an answer that is not a server result names its HTTP status", async () => {
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => true,
    fetchAPI: async () => new Response("<html>Bad gateway</html>", { status: 502 }),
    onResult: () => {},
  });
  await rejects(proxy(projects), {
    message: "Workspace API answered HTTP 502 without a result.",
  });
});

test("a completed write stays after a workspace switch", async () => {
  const f = fixture();
  f.afterRequest(f.switchWorkspace);
  expect(await f.proxy(createProject)).toEqual({ success: true, data: ["project"] });
  expect(f.requests).toHaveLength(1);
});

test("API permission failures pass through without a fallback or retry", async () => {
  const f = fixture();
  const denied: WorkspaceApiResult = {
    success: false,
    error: { code: "FORBIDDEN", message: "Access denied." },
  };
  f.setResult(denied);
  expect(await f.proxy(projects)).toEqual(denied);
  expect(f.requests).toHaveLength(1);
});

const proposalId = "6a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const pending: WorkspaceApiResult = {
  success: false,
  error: { code: "APPROVAL_PENDING", message: "Waiting for approval.", requestId: proposalId },
};
const recordIds = [crypto.randomUUID()];
const deleteTask: WorkspaceApiRequest = {
  ...projects,
  tool: "delete_records",
  input: { requestId: crypto.randomUUID(), recordType: "task", recordIds },
};
const deleted = { deleted: true, recordType: "task", recordIds };
const executed: ProposalOutcome = {
  status: "executed",
  receipt: { kind: "done", tool: "delete_records" },
  result: deleted,
};

function held(
  states: Awaited<ReturnType<ApprovalWaiter["status"]>>[],
  serverMs = 0,
  interactive = true,
  /** Realtime is live: each wait ends after the next of these delays, or at its limit. */
  hints?: number[],
) {
  let now = 0;
  const reads: number[] = [];
  const waits: string[] = [];
  const released: string[] = [];
  const received: { result: WorkspaceApiResult; decided?: { requestId: string } }[] = [];
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => true,
    fetchAPI: async () => {
      now += serverMs;
      return Response.json(pending, { status: 202 });
    },
    approval: {
      async status(organizationId, requestId) {
        expect({ organizationId, requestId }).toEqual({
          organizationId: "org-a",
          requestId: proposalId,
        });
        reads.push(now);
        return states[Math.min(reads.length - 1, states.length - 1)]!;
      },
      waiting(_request, requestId) {
        if (!interactive) return null;
        waits.push(requestId);
        return () => released.push(requestId);
      },
      sleep: async (milliseconds) => {
        now += milliseconds;
      },
      nextChange: (organizationId, milliseconds) => {
        if (!hints) return null;
        expect(organizationId).toBe("org-a");
        now += Math.min(hints.shift() ?? Infinity, milliseconds);
        return Promise.resolve();
      },
      now: () => now,
    },
    onResult: (_request, result, decided) => {
      received.push(decided ? { result, decided } : { result });
    },
  });
  return { proxy, reads, waits, released, received, elapsed: () => now };
}
const undecided = { status: "pending", outcome: null } as const;

test("an interactive call that needs approval waits and returns the executed tool result", async () => {
  const f = held([undecided, undecided, { status: "executed", outcome: executed }]);
  expect(await f.proxy(deleteTask)).toEqual({ success: true, data: deleted });
  expect(f.reads).toEqual([0, approvalPollMs, 2 * approvalPollMs]);
  expect(f.received).toEqual([
    { result: { success: true, data: deleted }, decided: { requestId: proposalId } },
  ]);
  expect(f.waits).toEqual([proposalId]);
  expect(f.released).toEqual([proposalId]);
});

test("while realtime is live, the decision's hint ends the wait without polling", async () => {
  const f = held([undecided, { status: "executed", outcome: executed }], 0, true, [4_000]);
  expect(await f.proxy(deleteTask)).toEqual({ success: true, data: deleted });
  expect(f.reads).toEqual([0, 4_000]);
});

test("while realtime is live, a lost decision hint is read again every 15 s until the wait ends", async () => {
  const f = held([undecided], 0, true, []);
  expect(await f.proxy(deleteTask)).toEqual(pending);
  expect(f.reads).toEqual([0, 15_000, 30_000, approvalWaitMs]);
  expect(f.received).toEqual([{ result: pending }]);
});

test("a declined or failed decision is the final result and says not to retry", async () => {
  expect(
    await held([{ status: "resolved", outcome: { status: "declined" } }]).proxy(deleteTask),
  ).toEqual({
    success: false,
    error: { code: "DECLINED", message: "Your owner declined this call. Do not retry it." },
  });
  const failed = held([{ status: "failed", outcome: { status: "failed", error: "Task gone." } }]);
  expect(await failed.proxy(deleteTask)).toEqual({
    success: false,
    error: { code: "FAILED", message: "Task gone." },
  });
  expect(failed.received[0]?.decided).toEqual({ requestId: proposalId });
});

test("an executed result that does not match the tool's output is not passed on", async () => {
  const f = held([{ status: "executed", outcome: { ...executed, result: { unexpected: 1 } } }]);
  const result = await f.proxy(deleteTask);
  expect(result.success ? null : result.error.code).toBe("RESULT_UNAVAILABLE");
});

test("an undecided call returns APPROVAL_PENDING unchanged after the wait, within 60 s", async () => {
  const f = held([undecided]);
  expect(await f.proxy(deleteTask)).toEqual(pending);
  expect(f.reads.at(-1)).toBeLessThanOrEqual(approvalWaitMs);
  expect(workspaceRequestTimeoutMs).toBeLessThanOrEqual(60_000);
  expect(f.received).toEqual([{ result: pending }]);
  expect(f.released).toEqual([proposalId]);
  const expired = held([{ status: "expired", outcome: null }]);
  expect(await expired.proxy(deleteTask)).toEqual(pending);
  expect(expired.reads).toHaveLength(1);
});

test("a slow server call counts against the wait, so main answers before the worker gives up", async () => {
  const f = held([undecided], 20_000);
  expect(await f.proxy(deleteTask)).toEqual(pending);
  expect(f.reads[0]).toBe(20_000);
  expect(f.elapsed()).toBeLessThanOrEqual(approvalWaitMs);
});

test("an unattended call never waits, but a retry of a decided call gets the decision", async () => {
  const open = held([undecided, { status: "executed", outcome: executed }], 0, false);
  expect(await open.proxy(deleteTask)).toEqual(pending);
  expect(open.reads).toEqual([0]);
  expect(open.waits).toEqual([]);
  const retried = held([{ status: "executed", outcome: executed }], 0, false);
  expect(await retried.proxy(deleteTask)).toEqual({ success: true, data: deleted });
  expect(retried.received[0]?.decided).toEqual({ requestId: proposalId });
});

test("the explicit result sink receives the verified request and its result before completion", async () => {
  const received: { request: WorkspaceApiRequest; result: WorkspaceApiResult }[] = [];
  const result: WorkspaceApiResult = { success: true, data: { id: "task" } };
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => true,
    fetchAPI: async () => Response.json(result),
    onResult: async (request, value) => {
      await Promise.resolve();
      received.push({ request, result: value });
    },
  });
  expect(await proxy(createProject)).toEqual(result);
  expect(received).toEqual([{ request: createProject, result }]);
});

test("a completed mutation with an unrecordable result forbids retry instead of claiming success", async () => {
  let calls = 0;
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => true,
    fetchAPI: async () => {
      calls++;
      return Response.json({ success: true, data: { id: "task" } });
    },
    onResult: () => {
      throw new Error("Runtime unavailable.");
    },
  });
  expect(await proxy(createProject)).toEqual({
    success: false,
    error: {
      code: "RESULT_UNAVAILABLE",
      message: "The server answered, but its result could not be recorded. Do not retry this call.",
    },
  });
  expect(calls).toBe(1);
});

test("only the preview image reaches the provider and only diagnostics are recorded", async () => {
  const root = { type: "Text" as const, props: { text: "private content" }, children: [] };
  const receipts: WorkspaceApiResult[] = [];
  let captures = 0;
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => true,
    onResult: (_request, result) => {
      receipts.push(result);
    },
    fetchAPI: async () =>
      Response.json({ success: true, data: { root, total: 1, counts: { Text: 1 }, issues: [] } }),
    capturePreview: async (input) => {
      captures++;
      expect(input).toEqual({ root, viewport: "mobile", theme: "dark" });
      return { jpeg: "AAAA", issues: [], width: 390, height: 844, contentHeight: 98 };
    },
  });
  const call = (viewport: string) =>
    proxy({
      ...projects,
      tool: "preview_interface",
      input: { interfaceId: crypto.randomUUID(), viewport },
    });
  expect(await call("check")).toEqual({
    success: true,
    data: { total: 1, counts: { Text: 1 }, issues: [] },
  });
  expect(await call("mobile")).toMatchObject({ success: true, data: { jpeg: "AAAA", width: 390 } });
  expect(captures).toBe(1);
  const recorded = JSON.stringify(receipts);
  expect(recorded).not.toContain("private content");
  expect(recorded).not.toContain("AAAA");
});

test("a desktop without capture returns a warning, never the render tree", async () => {
  const proxy = createMcpApiProxy({
    backend: "https://api.example.com",
    isActive: () => true,
    onResult: () => {},
    fetchAPI: async () =>
      Response.json({
        success: true,
        data: {
          root: { type: "Text", props: { text: "private" } },
          total: 1,
          counts: { Text: 1 },
          issues: [],
        },
      }),
  });
  const result = await proxy({
    ...projects,
    tool: "preview_interface",
    input: { interfaceId: crypto.randomUUID(), viewport: "desktop" },
  });
  expect(result).toEqual({
    success: true,
    data: {
      total: 1,
      counts: { Text: 1 },
      issues: ["Screenshot unavailable. Only structural checks ran."],
    },
  });
});
