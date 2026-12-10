import type { RatePolicy } from "./types";

// Initial safety ceilings, not measured capacity targets. Keep control traffic independent.
export const ratePolicies = {
  ingress: { name: "ip-api", kind: "bucket", capacity: 1800, refillPerSecond: 30 },
  authIngress: { name: "ip-auth", kind: "bucket", capacity: 300, refillPerSecond: 10 },
  controlIngress: { name: "ip-control", kind: "bucket", capacity: 600, refillPerSecond: 10 },
  realtime: { name: "ip-realtime", kind: "bucket", capacity: 30, refillPerSecond: 1 },
  reads: { name: "user-reads", kind: "bucket", capacity: 600, refillPerSecond: 10 },
  writes: { name: "user-writes", kind: "bucket", capacity: 120, refillPerSecond: 2 },
  control: { name: "user-control", kind: "bucket", capacity: 300, refillPerSecond: 5 },
  toolCalls: { name: "user-tool-calls", kind: "bucket", capacity: 300, refillPerSecond: 5 },
  toolReads: { name: "user-tool-reads", kind: "bucket", capacity: 600, refillPerSecond: 10 },
  toolWrites: { name: "user-tool-writes", kind: "bucket", capacity: 300, refillPerSecond: 5 },
  interfaceReads: { name: "interface-reads", kind: "bucket", capacity: 120, refillPerSecond: 2 },
  interfaceWrites: { name: "interface-writes", kind: "bucket", capacity: 30, refillPerSecond: 0.5 },
  linkTitles: { name: "link-titles", kind: "window", capacity: 120, windowSeconds: 60 },
} as const satisfies Record<string, RatePolicy>;

export function productPath(path: string) {
  return path.replace(/^\/api\/(?:v1|mobile)(?=\/|$)/, "");
}

// Paths also include dynamic turn IDs, so this predicate must accept arbitrary request paths.
// oxlint-disable-next-line deslop/prefer-literal-union -- Classifies URLs, including a dynamic host-route prefix.
export function isControlPath(path: string) {
  return (
    /^\/agent-work\/host(?:\/|$)/.test(path) ||
    path === "/agent-work/device/heartbeat" ||
    path === "/agent-work/device/requests/close"
  );
}
