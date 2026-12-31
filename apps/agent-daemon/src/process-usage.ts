import type { ProcessUsage } from "@substrate/contracts/agent-daemon";

const startedAt = Math.round(performance.timeOrigin);

export function readProcessUsage(): ProcessUsage {
  const { user, system } = process.cpuUsage();
  return {
    pid: process.pid,
    startedAt,
    cpuMicros: user + system,
    workingSetKiB: Math.round(process.memoryUsage.rss() / 1024),
  };
}
