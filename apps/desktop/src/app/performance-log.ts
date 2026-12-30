import type { WorkerRetention } from "@substrate/contracts/agent-daemon";
import type { sampleRenderer, trackWindowEvents } from "./window-performance.ts";
import type { ProcessMetric } from "electron";
import { appendFile, rename, stat } from "node:fs/promises";

type WorkspaceState = "closed" | "tray" | "minimized" | "focused" | "background";

function role(metric: ProcessMetric) {
  if (metric.type === "Browser") return "main";
  if (metric.type === "Tab") return "renderer";
  if (metric.type === "GPU") return "gpu";
  if (metric.name === "Substrate Harness" || metric.serviceName === "Substrate Harness")
    return "harness";
  if (metric.serviceName === "network.mojom.NetworkService") return "network";
  if (metric.serviceName === "audio.mojom.AudioService") return "audio";
  if (metric.serviceName === "video_capture.mojom.VideoCaptureService") return "videoCapture";
  return "other";
}

// Working sets include shared pages. Windows private bytes are commit, not resident RAM.
export function createPerformanceSampler() {
  let previous = new Map<number, { created: number; seconds: number | undefined }>();
  let last: number | undefined;
  return (metrics: ProcessMetric[], now: number) => {
    const intervalMs = last === undefined ? null : now - last;
    const next = new Map<number, { created: number; seconds: number | undefined }>();
    const processes = metrics.map((metric) => {
      const { pid, creationTime, cpu, memory } = metric;
      const seconds = cpu.cumulativeCPUUsage;
      const prior = previous.get(pid);
      next.set(pid, { created: creationTime, seconds });
      const elapsed =
        intervalMs && intervalMs > 0 && prior?.created === creationTime ? intervalMs / 1000 : null;
      // A new process has no baseline. 100% represents one fully occupied logical core.
      const corePercent =
        elapsed && seconds !== undefined && prior?.seconds !== undefined && seconds >= prior.seconds
          ? Number((((seconds - prior.seconds) / elapsed) * 100).toFixed(3))
          : null;
      const processRole = role(metric);
      return {
        role: processRole,
        pid,
        corePercent,
        electronCpuPercent: elapsed && seconds === undefined ? cpu.percentCPUUsage : undefined,
        workingSetKiB: memory.workingSetSize,
        // Process lifetime high-water marks can occur between samples. Never sum them.
        peakWorkingSetKiB:
          processRole === "renderer" || processRole === "gpu" ? memory.peakWorkingSetSize : undefined,
        privateCommitKiB: memory.privateBytes,
      };
    });
    previous = next;
    last = now;
    return { intervalMs, processes };
  };
}

export function startPerformanceLog(options: {
  path: string;
  version: string;
  startedAt: number;
  metrics: () => ProcessMetric[];
  workspace: () => WorkspaceState;
  meetingWindowOpen: () => boolean;
  workspaceCache: () => Record<string, number> | undefined;
  windowEvents: ReturnType<typeof trackWindowEvents>["snapshot"];
  meetingVisible: () => boolean;
  workerRetention: () => Promise<WorkerRetention[]> | undefined;
  realtimeChanges: () => number | undefined;
  renderers: (at: number) => Promise<Awaited<ReturnType<typeof sampleRenderer>>[]>;
}) {
  const sample = createPerformanceSampler();
  let writing: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout>;
  async function record() {
    const at = Date.now();
    const entry = {
      at: new Date(at).toISOString(),
      version: options.version,
      platform: process.platform,
      electron: process.versions.electron,
      startedAt: options.startedAt,
      workspaceAtSample: options.workspace(),
      meetingWindowOpen: options.meetingWindowOpen(),
      meetingVisible: options.meetingVisible(),
      windowEvents: options.windowEvents(),
      workerRetention: await options.workerRetention(),
      realtimeChanges: options.realtimeChanges(),
      mainHeapKiB: Math.round(process.memoryUsage().heapUsed / 1024),
      workspaceCache: options.workspaceCache(),
      ...sample(options.metrics(), at),
      renderers: await options.renderers(at).catch(() => undefined),
    };
    const file = await stat(options.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (file && file.size >= 4 * 1024 * 1024) await rename(options.path, `${options.path}.1`);
    await appendFile(options.path, `${JSON.stringify(entry)}\n`);
  }
  function capture() {
    writing ??= record().finally(() => {
      writing = undefined;
    });
    return writing;
  }
  function schedule(delay: number) {
    timer = setTimeout(() => {
      void capture().catch(() => {});
      schedule(60_000);
    }, delay);
    timer.unref();
  }
  schedule(10_000);
  return { capture, stop: () => clearTimeout(timer) };
}
