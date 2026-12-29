import type { BridgeAPI } from "./ipc.ts";
import { z } from "zod";

export const channel = "substrate:local-device";
export const statusChannel = "substrate:local-device:status";
export const localDeviceMode = z.enum(["bundled_local", "external_local", "remote_only"]);
export type LocalDeviceMode = z.infer<typeof localDeviceMode>;
export const localDeviceStatus = z.strictObject({
  mode: localDeviceMode,
  state: z.enum(["stopped", "starting", "running", "needs_reconnect", "error"]),
  ownership: z.enum(["none", "bundled", "external"]),
  deviceId: z.uuid().nullable(),
  endpoint: z.url().nullable(),
  bootstrapToken: z.string().nullable(),
  backgroundPersistence: z.boolean(),
  legacyInstallationId: z.uuid().nullable(),
  error: z.string().nullable(),
});
export type LocalDeviceStatus = z.infer<typeof localDeviceStatus>;
export const methods = {
  getStatus: { input: z.undefined(), output: localDeviceStatus },
  setMode: { input: localDeviceMode, output: localDeviceStatus },
  setBackgroundPersistence: { input: z.boolean(), output: localDeviceStatus },
  reconnect: {
    input: z.strictObject({ adoptAgents: z.boolean().optional() }).optional(),
    output: localDeviceStatus,
  },
  pickLocalFolder: { input: z.undefined(), output: z.string().nullable() },
  openExternal: {
    input: z.url().refine((value) => ["https:", "http:"].includes(new URL(value).protocol)),
  },
};
export type LocalDeviceAPI = BridgeAPI<typeof methods> & {
  onStatusChange(callback: (status: LocalDeviceStatus) => void): () => void;
};
