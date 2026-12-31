import { createPerformanceSampler, startPerformanceLog } from "./performance-log.ts";
import { expect, test, vi } from "bun:test";
import type { ProcessMetric } from "electron";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function metric(seconds: number, creationTime = 1): ProcessMetric {
  return {
    pid: 42,
    creationTime,
    type: "Utility",
    name: "Substrate Harness",
    cpu: { cumulativeCPUUsage: seconds, idleWakeupsPerSecond: 0, percentCPUUsage: 0 },
    memory: { workingSetSize: 500, peakWorkingSetSize: 700, privateBytes: 800 },
  };
}

test("CPU uses elapsed time and discards the baseline when a worker exits or its PID is reused", () => {
  const sample = createPerformanceSampler();
  expect(sample([metric(10)], 1000).processes[0]?.corePercent).toBeNull();
  expect(sample([metric(13)], 3000)).toMatchObject({
    intervalMs: 2000,
    processes: [
      { role: "harness", pid: 42, corePercent: 150, workingSetKiB: 500, privateCommitKiB: 800 },
    ],
  });
  expect(sample([metric(14, 2)], 4000).processes[0]?.corePercent).toBeNull();
  sample([], 5000);
  expect(sample([metric(16, 2)], 6000).processes[0]?.corePercent).toBeNull();
});

test("daemon and worker CPU use separate baselines and never double-count an Electron PID", () => {
  const sample = createPerformanceSampler();
  const daemon = { pid: 8, startedAt: 100, cpuMicros: 100_000, workingSetKiB: 512 };
  const worker = { ...daemon, pid: 9, workingSetKiB: 800 };
  const first = sample([metric(1)], 1000, daemon, [worker, { ...worker, pid: 42 }]);
  expect(first.processes.map((p) => p.corePercent)).toEqual([null, null, null]);
  const next = sample([metric(2)], 3000, { ...daemon, cpuMicros: 600_000 }, [
    { ...worker, cpuMicros: 300_000 },
  ]);
  expect(next.processes).toMatchObject([
    { pid: 42, corePercent: 50, privateCommitKiB: 800 },
    { role: "daemon", pid: 8, corePercent: 25, workingSetKiB: 512 },
    { role: "harness", pid: 9, corePercent: 10, workingSetKiB: 800 },
  ]);
  expect(next.processes[1]?.privateCommitKiB).toBeUndefined();
  expect(
    sample([], 4000, daemon, [{ ...worker, startedAt: 3500, cpuMicros: 500_000 }]).processes[1]
      ?.corePercent,
  ).toBeNull();
});

test("one scheduled sample and a simultaneous tray request share a write and rotate local history", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-perf-"));
  const path = join(directory, "performance.jsonl");
  vi.useFakeTimers();
  const metrics = vi.fn(() => [{ ...metric(1), type: "Tab" as const, name: "private title" }]);
  const diagnostics = vi.fn(async () => ({
    status: "ok" as const,
    daemon: { pid: 8, startedAt: 100, cpuMicros: 100_000, workingSetKiB: 512 },
    workers: [
      { pid: 9, activeRequests: 0, ownsJob: false, openSessions: true, idleTimerArmed: false },
    ],
  }));
  const log = startPerformanceLog({
    path,
    metrics,
    version: "1.2.3",
    startedAt: Date.now(),
    workspace: () => "tray",
    meetingWindowOpen: () => false,
    meetingVisible: () => false,
    windowEvents: () => ({
      everShown: true,
      workspaceChanges: 2,
      meetingChanges: 0,
      overlayCreations: 0,
    }),
    diagnostics,
    realtimeChanges: () => 3,
    workspaceCache: () => undefined,
    renderers: async () => [{ pid: 42 }],
  });
  try {
    await writeFile(`${path}.1`, "older");
    await writeFile(path, "x".repeat(4 * 1024 * 1024));
    vi.advanceTimersByTime(9999);
    expect(metrics).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await log.capture();
    expect(metrics).toHaveBeenCalledTimes(1);
    expect(diagnostics).toHaveBeenCalledTimes(1);
    expect((await readFile(`${path}.1`)).length).toBe(4 * 1024 * 1024);
    const line = await readFile(path, "utf8");
    expect(line).not.toContain("private title");
    const sample = JSON.parse(line);
    expect(sample).toMatchObject({
      workspaceAtSample: "tray",
      daemonStatus: "partial",
      workerRetention: [{ pid: 9, openSessions: true }],
      version: "1.2.3",
      meetingVisible: false,
      windowEvents: { everShown: true, workspaceChanges: 2 },
      realtimeChanges: 3,
      renderers: [{ pid: 42 }],
      processes: [
        { role: "renderer", workingSetKiB: 500, peakWorkingSetKiB: 700 },
        { role: "daemon", pid: 8, workingSetKiB: 512 },
      ],
    });
    expect(sample).not.toHaveProperty("workspaceCache");
    vi.advanceTimersByTime(60_000);
    await log.capture();
    expect((await readFile(path, "utf8")).trim().split("\n")).toHaveLength(2);
    log.stop();
    vi.advanceTimersByTime(120_000);
    expect(metrics).toHaveBeenCalledTimes(2);
  } finally {
    log.stop();
    vi.useRealTimers();
    await rm(directory, { recursive: true, force: true });
  }
});
