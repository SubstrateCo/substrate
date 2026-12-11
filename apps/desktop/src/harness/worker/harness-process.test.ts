import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import type { HarnessEvent } from "@substrate/contracts/harness-runtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { createHarnessProcess } from "./harness-process.ts";
import { afterEach, expect, test, vi } from "bun:test";
import type { ForkOptions } from "electron";
import { rejects } from "node:assert/strict";
import { EventEmitter } from "node:events";

type Sent = { id: number; method: string; value?: unknown };

class FakeChild extends EventEmitter {
  readonly sent: Sent[] = [];
  private waiters: { method: string; resolve: (message: Sent) => void }[] = [];
  killed = false;
  postMessage(message: Sent) {
    this.sent.push(message);
    for (const waiter of this.waiters.filter((entry) => entry.method === message.method)) {
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      waiter.resolve(message);
    }
  }
  posted(method: string) {
    const message = Promise.withResolvers<Sent>();
    this.waiters.push({ method, resolve: message.resolve });
    return message.promise;
  }
  kill() {
    if (this.killed) return;
    this.killed = true;
    this.emit("exit", 1);
  }
  answer(method: string, result?: IpcValue) {
    const request = this.sent.filter((entry) => entry.method === method).at(-1);
    this.emit("message", { id: request!.id, result });
  }
}

const turnId = "0d6f4c3e-8b4f-4c39-9d7e-3f1c2a5b6e71";

afterEach(() => {
  vi.useRealTimers();
});

function open(sessionId: string) {
  return {
    type: "open" as const,
    organizationId: "org-1",
    sessionId,
    agentId: "agent-1",
    folder: "main" as const,
    epoch: 0,
    prefix: "",
    mcpServers: [],
  };
}

function event(sessionId: string, body: Partial<HarnessEvent>): HarnessEvent {
  // SAFETY: tests build only the event fields the process reads.
  return {
    sessionId,
    organizationId: "org-1",
    turnId: null,
    generation: null,
    timestamp: 1,
    ...body,
  } as HarnessEvent;
}

async function started(timeouts?: { commandMs?: number; requestMs?: number }) {
  const events: HarnessEvent[] = [];
  const diagnostics: { event: string; fields: Record<string, string | number | boolean | null> }[] =
    [];
  const child = new FakeChild();
  const worker = createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    (entry) => events.push(entry),
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    { ...timeouts, log: (event, fields = {}) => diagnostics.push({ event, fields }) },
  );
  child.answer("initialize");
  const current = child;
  async function openSession(sessionId: string) {
    const sent = current.posted("execute");
    const pending = worker.request("execute", open(sessionId));
    await sent;
    current.answer("execute", { id: sessionId });
    await pending;
  }
  return { worker, events, child: current, openSession, diagnostics };
}

function closed(events: HarnessEvent[]) {
  return events.flatMap((entry) =>
    entry.type === "session.closed"
      ? [[entry.sessionId, entry.reason, entry.turnId, entry.generation]]
      : [],
  );
}

test("a failed workspace call gives the worker its cause for the diagnostic log", async () => {
  const child = new FakeChild();
  createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    () => {},
    async () => {
      throw new Error("Workspace API answered HTTP 502 without a result.");
    },
    async () => ({ success: true, data: {} }),
  );
  child.answer("initialize");
  child.emit("message", { id: 7, api: { tool: "upload_file" } });
  // The answer is posted after the proxy's rejection settles.
  await new Promise((resolve) => setImmediate(resolve));
  expect<unknown>(child.sent.at(-1)).toEqual({
    apiResponse: 7,
    error: "Workspace API answered HTTP 502 without a result.",
  });
});

test("worker keeps OS login identity and proxy without inheriting provider credentials", () => {
  const keys = ["USER", "LOGNAME", "HTTPS_PROXY", "ANTHROPIC_API_KEY"] as const;
  const previous = keys.map((key) => [key, process.env[key]] as const);
  const child = new FakeChild();
  let environment: ForkOptions["env"];
  process.env.USER = "mac-user";
  process.env.LOGNAME = "mac-login";
  process.env.HTTPS_PROXY = "http://proxy.example:8080";
  process.env.ANTHROPIC_API_KEY = "not-for-the-worker";
  try {
    createHarnessProcess(
      {
        fork: (_entry, _args, options) => {
          environment = options.env;
          return child;
        },
      },
      "entry",
      "account",
      () => {},
      async () => ({ success: true, data: {} }),
      async () => ({ success: true, data: {} }),
    );
    child.answer("initialize");
    expect(environment).toMatchObject({
      USER: "mac-user",
      LOGNAME: "mac-login",
      HTTPS_PROXY: "http://proxy.example:8080",
    });
    expect(environment).not.toHaveProperty("ANTHROPIC_API_KEY");
  } finally {
    child.kill();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("auth changes use a local hint, not persisted harness events, and stop after exit", () => {
  const child = new FakeChild();
  const events: HarnessEvent[] = [];
  const changes: string[] = [];
  createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    (event) => events.push(event),
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    {},
    undefined,
    (harness) => changes.push(harness),
  );
  child.answer("initialize");
  child.emit("message", { authChanged: "codex", accounts: [{ email: "private@example.com" }] });
  child.emit("message", { authChanged: "not-a-harness" });
  expect(changes).toEqual(["codex"]);
  expect(events).toEqual([]);
  child.kill();
  child.emit("message", { authChanged: "claude" });
  expect(changes).toEqual(["codex"]);
});

test("status hints forward only known harnesses and cannot escape a stopped worker", () => {
  const child = new FakeChild();
  const changes: string[] = [];
  const events: HarnessEvent[] = [];
  createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    (event) => events.push(event),
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    {},
    undefined,
    undefined,
    (harness) => changes.push(harness),
  );
  child.answer("initialize");
  child.emit("message", { statusChanged: "codex", accounts: [{ email: "private@example.com" }] });
  child.emit("message", { statusChanged: "not-a-harness" });
  expect(changes).toEqual(["codex"]);
  expect(events).toEqual([]);
  child.kill();
  child.emit("message", { statusChanged: "claude" });
  expect(changes).toEqual(["codex"]);
});

test("worker exit closes every open session with its live turn", async () => {
  const f = await started();
  await f.openSession("session-1");
  await f.openSession("session-2");
  await f.openSession("session-3");
  f.child.emit("message", {
    event: event("session-2", { type: "turn.started", turnId, generation: 3 }),
  });
  f.child.emit("message", {
    event: event("session-3", { type: "session.closed", reason: "idle" }),
  });
  const sent = f.child.posted("execute");
  const pending = f.worker.request("execute", open("session-4"));
  await sent;
  f.child.emit("exit", 1);
  await rejects(pending, { code: "worker-stopped" });
  expect(closed(f.events)).toEqual([
    ["session-3", "idle", null, null],
    ["session-1", "worker_exited", null, null],
    ["session-2", "worker_exited", turnId, 3],
    ["session-4", "worker_exited", null, null],
  ]);
  f.child.emit("exit", 1);
  expect(closed(f.events)).toHaveLength(4);
});

test("a slow session command fails alone; the worker and its sessions keep running", async () => {
  vi.useFakeTimers();
  const f = await started({ commandMs: 20 });
  await f.openSession("session-1");
  const compact = f.worker.request("execute", {
    type: "compact",
    organizationId: "org-1",
    sessionId: "session-1",
  });
  const failed = rejects(compact, { code: "timeout" });
  await advanceTimersAsync(20);
  await failed;
  expect(f.child.killed).toBe(false);
  expect(closed(f.events)).toEqual([]);
  expect(f.diagnostics).toContainEqual({
    event: "harness.worker.request-timeout",
    fields: expect.objectContaining({
      command: "compact",
      sessionId: "session-1",
      workMayContinue: true,
      deadlineMs: 20,
    }),
  });
  f.child.answer("execute");
  expect(f.diagnostics.at(-1)).toMatchObject({ event: "harness.worker.unmatched-response" });
  const sent = f.child.posted("inspect");
  const status = f.worker.request("inspect");
  await sent;
  f.child.answer("inspect", []);
  expect(await status).toEqual([]);
});

test("a hung worker request stops the worker and closes its sessions", async () => {
  vi.useFakeTimers();
  const f = await started({ requestMs: 20 });
  await f.openSession("session-1");
  const stopped = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  await advanceTimersAsync(20);
  await stopped;
  expect(f.child.killed).toBe(true);
  expect(f.diagnostics).toContainEqual({
    event: "harness.worker.request-timeout",
    fields: expect.objectContaining({ method: "inspect", workMayContinue: false, deadlineMs: 20 }),
  });
  expect(closed(f.events)).toEqual([["session-1", "worker_exited", null, null]]);
});

test("dispose closes every open session", async () => {
  const f = await started();
  await f.openSession("session-1");
  f.worker.dispose();
  expect(closed(f.events)).toEqual([["session-1", "worker_exited", null, null]]);
});

for (const code of ["resume-failed", "not-initialized", "ENOENT", "toString", undefined])
  test(`worker failures forward only registered codes: ${code ?? "missing"}`, async () => {
    const f = await started();
    const sent = f.child.posted("inspect");
    const pending = f.worker.request("inspect");
    const request = await sent;
    f.child.emit("message", { id: request.id, error: "Native details", code });
    await rejects(pending, {
      code: code === "resume-failed" || code === "not-initialized" ? code : "harness-error",
      message: "Harness operation failed.",
    });
    f.worker.dispose();
    f.child.answer("dispose");
  });
