import { agentWorkChangeChannel, type AgentWorkChange } from "../agent-work/desktop.ts";
import { harnessKinds } from "../harness-runtime/kinds.ts";
import {
  authChangeChannel,
  skillsChangeChannel,
  statusChangeChannel,
  type HarnessChange,
  type HarnessSkillsChange,
} from "../harness/ipc.ts";
import { previewOptions } from "../interfaces/preview.ts";
import { realtimeEvent } from "../realtime/protocol.ts";
import { z } from "zod";

export const daemonProtocol = 1;
export const initialize = z.strictObject({
  protocol: z.literal(daemonProtocol),
  backend: z.url(),
  installationId: z.uuid(),
  accountsDirectory: z.string().min(1),
  cacheDirectory: z.string().min(1),
  device: z.strictObject({ name: z.string(), platform: z.string() }),
});
export type DaemonConfig = Omit<z.input<typeof initialize>, "protocol">;
export const daemonMethod = z.enum([
  "start",
  "realtime",
  "organization",
  "diagnostics",
  "agentWork",
  "harness",
]);
export const clientMethod = z.enum([
  "api",
  "pickWorkspace",
  "capturePreview",
  "encrypt",
  "decrypt",
  "openBrowser",
  "event",
  "sessionChanged",
]);

export const bridgeCall = z.strictObject({ method: z.string(), value: z.json().optional() });
export const update = z.union([
  realtimeEvent,
  z.object({
    type: z.literal("status"),
    status: z.enum(["connecting", "connected", "disconnected", "forbidden"]),
  }),
]);
export const apiRequest = z.strictObject({
  url: z.url(),
  method: z.enum(["GET", "POST", "DELETE", "PATCH", "PUT"]),
  body: z.string().optional(),
});
export const apiResponse = z.object({
  status: z.number().int(),
  body: z.string(),
  headers: z.record(z.string(), z.string()),
});
export const capture = previewOptions;
export const capturedPreview = z.object({
  jpeg: z.string(),
  width: z.number(),
  height: z.number(),
  contentHeight: z.number(),
  issues: z.array(z.string()),
});
export const event = z.discriminatedUnion("channel", [
  z.object({
    channel: z.literal(agentWorkChangeChannel),
    value: z.object({ userAgentId: z.string().optional(), turnId: z.string().optional() }),
  }),
  z.object({
    channel: z.enum([authChangeChannel, statusChangeChannel]),
    value: z.object({ organizationId: z.string(), harness: z.enum(harnessKinds) }),
  }),
  z.object({
    channel: z.literal(skillsChangeChannel),
    value: z.object({ organizationId: z.string(), agentId: z.string() }),
  }),
]);
export type DaemonEvent = AgentWorkChange | HarnessChange | HarnessSkillsChange;
export const workerRetention = z.object({
  activeRequests: z.number(),
  ownsJob: z.boolean(),
  openSessions: z.boolean(),
  idleTimerArmed: z.boolean(),
  restoredBy: z.string().optional(),
  restoredScanSource: z.enum(["scheduled", "explicit"]).optional(),
  idleDeadlineAt: z.number().optional(),
});
export type WorkerRetention = z.output<typeof workerRetention>;

export const processUsage = z.object({
  pid: z.int().positive(),
  startedAt: z.int().positive(),
  cpuMicros: z.int().nonnegative(),
  workingSetKiB: z.int().nonnegative(),
});
export type ProcessUsage = z.output<typeof processUsage>;
export const daemonDiagnostics = z.object({
  daemon: processUsage,
  workers: z.array(
    workerRetention.extend({
      pid: z.int().positive(),
      metrics: processUsage.optional(),
    }),
  ),
});
export type DaemonDiagnostics =
  | ({ status: "ok" } & z.output<typeof daemonDiagnostics>)
  | { status: "inactive" | "unavailable" };
