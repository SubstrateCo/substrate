import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import type { HarnessEvent } from "@substrate/contracts/harness-runtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import {
  createHarnessProcess,
  makeHarnessProcess,
  type WorkerRetention,
} from "./harness-process.ts";
import { afterEach, expect, jest, test } from "bun:test";
import { Effect, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import type { ForkOptions } from "node:child_process";
import { rejects } from "node:assert/strict";
import { EventEmitter } from "node:events";

type Sent = { id: number; method: string; value?: unknown; resume?: unknown };

class FakeChild extends EventEmitter {
  readonly sent: Sent[] = [];
  private waiters: { method: string; resolve: (message: Sent) => void }[] = [];
  killed = false;
  failNextPost = false;
  postMessage(message: Sent) {
    if (this.failNextPost) {
      this.failNextPost = false;
      throw new Error("IPC channel closed.");
    }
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

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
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

async function started(timeouts?: { commandMs?: number; requestMs?: number }, initialize = true) {
  const runtime = ManagedRuntime.make(TestClock.layer());
  await runtime.runPromise(TestClock.setTime(0));
  const clock = await runtime.runPromise(TestClock.testClockWith(Effect.succeed));
  const events: HarnessEvent[] = [];
  const diagnostics: { event: string; fields: Record<string, string | number | boolean | null> }[] =
    [];
  const child = new FakeChild();
  const worker = runtime.runSync(
    makeHarnessProcess(
      { fork: () => child },
      "entry",
      "account",
      (entry) => events.push(entry),
      async () => ({ success: true, data: {} }),
      async () => ({ success: true, data: {} }),
      { ...timeouts, log: (event, fields = {}) => diagnostics.push({ event, fields }) },
    ),
  );
  cleanups.push(async () => {
    child.kill();
    await runtime.dispose();
  });
  if (initialize) child.answer("initialize");
  const current = child;
  async function openSession(sessionId: string) {
    const sent = current.posted("execute");
    const pending = worker.request("execute", open(sessionId));
    await sent;
    current.answer("execute", { id: sessionId });
    await pending;
  }
  return {
    worker,
    events,
    child: current,
    openSession,
    diagnostics,
    advance: (ms: number) => runtime.runPromise(TestClock.adjust(ms)),
    deadlines: () => clock.stateUnsafe().sleeps.map(([at]) => at),
  };
}

function closed(events: HarnessEvent[]) {
  return events.flatMap((entry) =>
    entry.type === "session.closed"
      ? [[entry.sessionId, entry.reason, entry.turnId, entry.generation]]
      : [],
  );
}

test("the default retires after 90 idle seconds without respawning between minute scan retries", async () => {
  jest.useFakeTimers();
  const children = [new FakeChild(), new FakeChild()];
  const retention = new Set<() => WorkerRetention>();
  let forks = 0;
  const worker = createHarnessProcess(
    { fork: () => children[forks++]! },
    "entry",
    "account",
    () => {},
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    { retention },
  );
  const first = children[0]!;
  try {
    first.answer("initialize");
    await advanceTimersAsync();
    // A spaced minute retry can arrive just after a 60-second idle deadline.
    for (let tick = 0; tick < 5; tick++) {
      await advanceTimersAsync(61_000, 1_000);
      expect(first.sent.some((entry) => entry.method === "dispose")).toBe(false);
      const sent = first.posted("scanSkillPackages");
      const scan = worker.request("scanSkillPackages", {
        organizationId: "org-1",
        agentId: "agent-1",
        harness: "codex",
        scheduled: true,
      });
      await sent;
      first.answer("scanSkillPackages", {});
      expect(await scan).toEqual({});
    }
    expect(forks).toBe(1);
    const state = Array.from(retention, (read) => read())[0]!;
    expect(state.idleDeadlineAt! - Date.now()).toBe(90_000);
    // Bun 1.4.4 can round an 89,999 ms advance up to the deadline.
    await advanceTimersAsync(89_000, 1_000);
    expect(first.sent.some((entry) => entry.method === "dispose")).toBe(false);
    await advanceTimersAsync(1_000, 1_000);
    expect(first.sent.at(-1)?.method).toBe("dispose");
    first.answer("dispose");
    await advanceTimersAsync();
    expect(first.killed).toBe(true);
    expect(retention.size).toBe(0);
    const inspection = worker.request("inspect");
    expect(forks).toBe(2);
    const sent = children[1]!.posted("inspect");
    children[1]!.answer("initialize");
    await sent;
    children[1]!.answer("inspect", []);
    expect(await inspection).toEqual([]);
  } finally {
    worker.dispose();
    for (const child of children) child.kill();
    await advanceTimersAsync();
    jest.useRealTimers();
  }
});

test("initialization alone retires the eligible worker without another request", async () => {
  const child = new FakeChild();
  const retention = new Set<() => WorkerRetention>();
  const retired: Record<string, string | number | boolean | null>[] = [];
  const worker = createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    () => {},
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    {
      idleMs: 20,
      retention,
      log: (event, fields = {}) => {
        if (event === "harness.worker.retirement-requested") retired.push(fields);
      },
    },
  );
  try {
    child.answer("initialize");
    await new Promise((resolve) => setImmediate(resolve));
    const state = Array.from(retention, (read) => read())[0]!;
    expect(state.idleTimerArmed).toBe(true);
    expect(state.idleDeadlineAt! - Date.now()).toBeLessThanOrEqual(20);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(child.sent.at(-1)?.method).toBe("dispose");
    child.answer("dispose");
    await new Promise((resolve) => setImmediate(resolve));
    expect(child.killed).toBe(true);
    expect(retired).toMatchObject([{ reason: "idle" }]);
    expect(retention.size).toBe(0);
  } finally {
    worker.dispose();
    child.kill();
  }
});

test("one synced worker drops to zero when idle and concurrent reads share one restored process", async () => {
  const children = [new FakeChild(), new FakeChild()];
  const retention = new Set<() => WorkerRetention>();
  let forks = 0;
  const worker = createHarnessProcess(
    { fork: () => children[forks++]! },
    "entry",
    "account",
    () => {},
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    { idleMs: 20, retention },
  );
  const first = children[0]!;
  const second = children[1]!;
  const configuration = {
    organizationId: "org-1",
    agents: [
      {
        id: "agent-1",
        harness: "codex" as const,
        enabled: true,
        instructions: "",
        managedSkills: [],
        tools: null,
      },
    ],
  };
  try {
    first.answer("initialize");
    expect(Array.from(retention, (read) => read())).toEqual([
      { activeRequests: 0, ownsJob: false, openSessions: false, idleTimerArmed: false },
    ]);
    const sent = first.posted("configure");
    const configured = worker.request("configure", configuration);
    await sent;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(first.sent.some((entry) => entry.method === "dispose")).toBe(false);
    first.answer("configure");
    await configured;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(first.sent.at(-1)?.method).toBe("dispose");
    first.answer("dispose");
    await new Promise((resolve) => setImmediate(resolve));
    expect(first.killed).toBe(true);
    await worker.request("closeOrganization", "org-1");
    expect(forks).toBe(1);
    expect(retention.size).toBe(0);
    const reads = Promise.all([worker.request("inspect"), worker.request("inspect")]);
    expect(forks).toBe(2);
    expect(Array.from(retention, (read) => read())).toMatchObject([{ restoredBy: "inspect" }]);
    expect(second.sent[0]?.resume).toEqual([configuration]);
    second.answer("initialize");
    await new Promise((resolve) => setImmediate(resolve));
    for (const entry of second.sent.filter((m) => m.method === "inspect"))
      second.emit("message", { id: entry.id, result: [] });
    expect(await reads).toEqual([[], []]);
    const opening = second.posted("execute");
    const opened = worker.request("execute", open("session"));
    await opening;
    second.answer("execute", {});
    await opened;
    expect(Array.from(retention, (read) => read())).toEqual([
      {
        activeRequests: 0,
        ownsJob: false,
        openSessions: true,
        idleTimerArmed: false,
        restoredBy: "inspect",
      },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(second.sent.at(-1)?.method).toBe("execute");
    second.emit("message", { event: event("session", { type: "session.closed", reason: "idle" }) });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(second.sent.at(-1)?.method).toBe("dispose");
    expect(retention.size).toBe(0);
  } finally {
    worker.dispose();
    for (const child of children) child.kill();
  }
  await rejects(worker.request("inspect"), { code: "worker-stopped" });
});

for (const scheduled of [false, true])
  test(`each restoration records its first request and scan source (${scheduled ? "scheduled" : "explicit"}) before readiness`, async () => {
    const children = [new FakeChild(), new FakeChild(), new FakeChild()];
    const retention = new Set<() => WorkerRetention>();
    const starts: Record<string, string | number | boolean | null>[] = [];
    let forks = 0;
    const worker = createHarnessProcess(
      { fork: () => children[forks++]! },
      "entry",
      "private-account",
      () => {},
      async () => ({ success: true, data: {} }),
      async () => ({ success: true, data: {} }),
      {
        idleMs: 20,
        retention,
        log: (event, fields = {}) => {
          if (event === "harness.worker.started") starts.push(fields);
        },
      },
    );
    try {
      children[0]!.answer("initialize");
      const initialSent = children[0]!.posted("inspect");
      const initial = worker.request("inspect");
      await initialSent;
      children[0]!.answer("inspect", []);
      await initial;
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(retention.size).toBe(0);
      children[0]!.answer("dispose");

      const scan = worker.request("scanSkillPackages", {
        organizationId: "private-organization",
        agentId: "private-agent",
        harness: "codex",
        scheduled,
      });
      const inspection = worker.request("inspect");
      expect(forks).toBe(2);
      expect(Array.from(retention, (read) => read())).toEqual([
        {
          activeRequests: 2,
          ownsJob: false,
          openSessions: false,
          idleTimerArmed: false,
          restoredBy: "scanSkillPackages",
          restoredScanSource: scheduled ? "scheduled" : "explicit",
        },
      ]);
      const scanSent = children[1]!.posted("scanSkillPackages");
      children[1]!.answer("initialize");
      await scanSent;
      children[1]!.answer("scanSkillPackages", {});
      children[1]!.answer("inspect", []);
      await Promise.all([scan, inspection]);
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(retention.size).toBe(0);
      children[1]!.answer("dispose");

      const sent = children[2]!.posted("execute");
      const opening = worker.request("execute", open("private-session"));
      expect(forks).toBe(3);
      expect(starts).toMatchObject([
        { restoredBy: "startup" },
        { restoredBy: "scanSkillPackages", scanSource: scheduled ? "scheduled" : "explicit" },
        { restoredBy: "execute" },
      ]);
      expect(Array.from(retention, (read) => read())).toMatchObject([{ restoredBy: "execute" }]);
      children[2]!.answer("initialize");
      await sent;
      children[2]!.answer("execute", {});
      await opening;
      expect(Array.from(retention, (read) => read())).toEqual([
        {
          activeRequests: 0,
          ownsJob: false,
          openSessions: true,
          idleTimerArmed: false,
          restoredBy: "execute",
        },
      ]);
    } finally {
      worker.dispose();
      for (const child of children) child.kill();
    }
    expect(retention.size).toBe(0);
  });

test("an update finishing before its response parks and retains both pages of truncated output", async () => {
  const child = new FakeChild();
  let forks = 0;
  const worker = createHarnessProcess(
    {
      fork: () => {
        forks++;
        return child;
      },
    },
    "entry",
    "account",
    () => {},
    async () => ({ success: true, data: {} }),
    async () => ({ success: true, data: {} }),
    { idleMs: 20 },
  );
  try {
    child.answer("initialize");
    const sent = child.posted("installHarness");
    const started = worker.request("installHarness", { harness: "claude", action: "update" });
    await sent;
    const job = {
      jobId: turnId,
      harness: "claude",
      action: "update",
      status: "running",
      output: "",
      cursor: 0,
      hasMore: false,
      outputTruncated: false,
    };
    child.emit("message", { job });
    const page = 32 * 1024;
    const done = {
      ...job,
      status: "failed",
      error: "failed verification",
      version: "1.0",
      output: "a".repeat(page) + "b".repeat(page),
      cursor: 2 * page + 17,
      outputTruncated: true,
    };
    child.emit("message", { job: done });
    child.answer("installHarness", job);
    await started;
    await child.posted("dispose");
    child.answer("dispose");
    expect(await worker.request("readInstall", { jobId: turnId, cursor: 0 })).toEqual({
      ...done,
      output: "a".repeat(page),
      cursor: page + 17,
      hasMore: true,
    });
    expect(await worker.request("readInstall", { jobId: turnId, cursor: page + 17 })).toEqual({
      ...done,
      output: "b".repeat(page),
    });
    expect(forks).toBe(1);
  } finally {
    worker.dispose();
    child.kill();
  }
});

for (const method of ["signIn", "installHarness"] as const) {
  test(`${method} keeps a running job alive, then parks without a final poll and serves late reads`, async () => {
    const child = new FakeChild();
    let forks = 0;
    const retention = new Set<() => WorkerRetention>();
    const worker = createHarnessProcess(
      {
        fork: () => {
          forks++;
          return child;
        },
      },
      "entry",
      "account",
      () => {},
      async () => ({ success: true, data: {} }),
      async () => ({ success: true, data: {} }),
      { idleMs: 20, retention },
    );
    try {
      child.answer("initialize");
      const sent = child.posted(method);
      const started =
        method === "signIn"
          ? worker.request(method, { harness: "claude", methodId: "login" })
          : worker.request(method, { harness: "claude", action: "update" });
      await sent;
      expect(Array.from(retention, (read) => read())).toMatchObject([{ activeRequests: 1 }]);
      const job = {
        ...(method === "signIn"
          ? { loginId: turnId, type: "terminal" }
          : { jobId: turnId, action: "update", hasMore: false, outputTruncated: false }),
        harness: "claude",
        status: "running",
        output: "",
        cursor: 0,
      };
      child.emit("message", { job });
      child.answer(method, job);
      await started;
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(child.sent.at(-1)?.method).toBe(method);
      expect(Array.from(retention, (read) => read())).toEqual([
        { activeRequests: 0, ownsJob: true, openSessions: false, idleTimerArmed: false },
      ]);
      const done = { ...job, status: "succeeded", output: "done", cursor: 4 };
      child.emit("message", { job: done });
      expect(Array.from(retention, (read) => read())).toMatchObject([
        { ownsJob: false, idleTimerArmed: true },
      ]);
      await child.posted("dispose");
      child.answer("dispose");
      const result =
        method === "signIn"
          ? await worker.request("readSignIn", { loginId: turnId, cursor: 1 })
          : await worker.request("readInstall", { jobId: turnId, cursor: 1 });
      expect(result).toEqual({ ...done, output: "one" });
      expect(forks).toBe(1);
    } finally {
      worker.dispose();
      child.kill();
    }
    expect(retention.size).toBe(0);
    await rejects(worker.request("readInstall", { jobId: turnId, cursor: 0 }), {
      code: "worker-stopped",
    });
  });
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

test("worker keeps OS platform, login identity and proxy without inheriting provider credentials", () => {
  const keys = ["OS", "USER", "LOGNAME", "HTTPS_PROXY", "ANTHROPIC_API_KEY"] as const;
  const previous = keys.map((key) => [key, process.env[key]] as const);
  const child = new FakeChild();
  let environment: ForkOptions["env"];
  process.env.OS = "Windows_NT";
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
      OS: "Windows_NT",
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

for (const hint of ["authChanged", "statusChanged"] as const) {
  test(`${hint} forwards only known harnesses as local hints and stops after exit`, () => {
    const child = new FakeChild();
    const events: HarnessEvent[] = [];
    const auth: string[] = [];
    const status: string[] = [];
    createHarnessProcess(
      { fork: () => child },
      "entry",
      "account",
      (event) => events.push(event),
      async () => ({ success: true, data: {} }),
      async () => ({ success: true, data: {} }),
      {},
      undefined,
      (harness) => auth.push(harness),
      (harness) => status.push(harness),
    );
    child.answer("initialize");
    child.emit("message", { [hint]: "codex", accounts: [{ email: "private@example.com" }] });
    child.emit("message", { [hint]: "not-a-harness" });
    const expected = hint === "authChanged" ? [["codex"], []] : [[], ["codex"]];
    expect([auth, status]).toEqual(expected);
    expect(events).toEqual([]);
    child.kill();
    child.emit("message", { [hint]: "claude" });
    expect([auth, status]).toEqual(expected);
    expect(events).toEqual([]);
  });
}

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

test("worker exit closes the replacement when the previous epoch closed during open", async () => {
  const f = await started();
  await f.openSession("session-1");
  const posted = f.child.posted("execute");
  const replacement = f.worker.request("execute", { ...open("session-1"), epoch: 1 });
  await posted;
  f.child.emit("message", {
    event: event("session-1", { type: "session.closed", reason: "closed" }),
  });
  f.child.answer("execute", { id: "session-1" });
  await replacement;
  f.child.emit("message", {
    event: event("session-1", { type: "turn.started", turnId, generation: 2 }),
  });
  f.child.emit("exit", 1);
  expect(closed(f.events)).toEqual([
    ["session-1", "closed", null, null],
    ["session-1", "worker_exited", turnId, 2],
  ]);
});

test("a slow session command fails alone; the worker and its sessions keep running", async () => {
  const f = await started({ commandMs: 20 });
  await f.openSession("session-1");
  const compact = f.worker.request("execute", {
    type: "compact",
    organizationId: "org-1",
    sessionId: "session-1",
  });
  const failed = rejects(compact, { code: "timeout" });
  await f.advance(20);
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
  const f = await started({ requestMs: 20 });
  await f.openSession("session-1");
  const stopped = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  await f.advance(20);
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

test("worker exit rejects all pending calls and releases its event listeners", async () => {
  const f = await started();
  const firstSent = f.child.posted("inspect");
  const first = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  await firstSent;
  const secondSent = f.child.posted("inspect");
  const second = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  await secondSent;
  f.child.emit("exit", 1);
  await Promise.all([first, second]);
  expect(f.child.listenerCount("message")).toBe(0);
  expect(f.child.listenerCount("exit")).toBe(0);
  expect(f.deadlines()).toEqual([]);
  await rejects(f.worker.request("inspect"), { code: "worker-stopped" });
});

test("a completed request releases its deadline without stopping the worker", async () => {
  const f = await started({ requestMs: 20 });
  const sent = f.child.posted("inspect");
  const result = f.worker.request("inspect");
  await sent;
  expect(f.deadlines()).toEqual([20]);
  f.child.answer("inspect", []);
  expect(await result).toEqual([]);
  expect(f.deadlines()).toEqual([]);
  await f.advance(20);
  expect(f.child.killed).toBe(false);
});

test("an IPC send failure stops the worker instead of leaving a pending request", async () => {
  const f = await started();
  await f.openSession("session-1");
  f.child.failNextPost = true;
  await rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  expect(f.child.killed).toBe(true);
  expect(closed(f.events)).toEqual([["session-1", "worker_exited", null, null]]);
});

test("initialization timeout rejects callers waiting for readiness", async () => {
  const f = await started({ requestMs: 20 }, false);
  const pending = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  await f.advance(20);
  await pending;
  expect(f.child.killed).toBe(true);
  expect(f.child.sent.map((entry) => entry.method)).toEqual(["initialize"]);
  expect(f.deadlines()).toEqual([]);
});

for (const acknowledged of [true, false])
  test(`dispose stops the worker ${acknowledged ? "on acknowledgement" : "at its deadline"}`, async () => {
    const f = await started();
    const sent = f.child.posted("inspect");
    const pending = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
    await sent;
    f.worker.dispose();
    f.worker.dispose();
    if (acknowledged) f.child.answer("dispose");
    else {
      await f.advance(1_999);
      expect(f.child.killed).toBe(false);
      await f.advance(1);
    }
    await pending;
    expect(f.child.killed).toBe(true);
    expect(f.child.sent.filter((entry) => entry.method === "dispose")).toHaveLength(1);
    expect(f.deadlines()).toEqual([]);
  });

test("a failed shutdown send still releases the worker and pending calls", async () => {
  const f = await started();
  const sent = f.child.posted("inspect");
  const pending = rejects(f.worker.request("inspect"), { code: "worker-stopped" });
  await sent;
  f.child.failNextPost = true;
  f.worker.dispose();
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  expect(f.child.killed).toBe(true);
  expect(f.deadlines()).toEqual([]);
});

test("proxy work cannot reply after the worker exits", async () => {
  const child = new FakeChild();
  const response = Promise.withResolvers<{ success: true; data: {} }>();
  createHarnessProcess(
    { fork: () => child },
    "entry",
    "account",
    () => {},
    () => response.promise,
    async () => ({ success: true, data: {} }),
  );
  child.answer("initialize");
  child.emit("message", { id: 7, api: { tool: "upload_file" } });
  child.kill();
  response.resolve({ success: true, data: {} });
  await new Promise((resolve) => setImmediate(resolve));
  expect(child.sent.map((entry) => entry.method)).toEqual(["initialize"]);
});

for (const code of [
  "resume-failed",
  "not-initialized",
  "native-database-locked",
  "ENOENT",
  "toString",
  undefined,
])
  test(`worker failures forward only registered codes: ${code ?? "missing"}`, async () => {
    const f = await started();
    const sent = f.child.posted("inspect");
    const pending = f.worker.request("inspect");
    const request = await sent;
    f.child.emit("message", { id: request.id, error: "Native details", code });
    await rejects(pending, {
      code:
        code === "resume-failed" || code === "not-initialized" || code === "native-database-locked"
          ? code
          : "harness-error",
      message: "Harness operation failed.",
    });
    f.worker.dispose();
    f.child.answer("dispose");
  });
