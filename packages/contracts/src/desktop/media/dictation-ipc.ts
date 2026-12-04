import type { BridgeAPI } from "../ipc.ts";
import { z } from "zod";

export const channel = "substrate:dictation";
export const statusChannel = "substrate:dictation:status";
export const dictationStatus = z.object({
  installed: z.boolean(),
  enabled: z.boolean(),
  phase: z.enum(["idle", "starting", "recording", "transcribing"]),
  operation: z.uuid().nullable(),
  error: z.string().nullable(),
});
export type DictationStatus = z.infer<typeof dictationStatus>;
const operation = z.object({ id: z.uuid() });
export const methods = {
  get: { input: z.undefined(), output: dictationStatus },
  setEnabled: { input: z.boolean(), output: dictationStatus },
  start: { input: operation },
  finish: { input: operation, output: z.string() },
  cancel: { input: operation },
};
export type DictationAPI = BridgeAPI<typeof methods> & {
  onChange(callback: (status: DictationStatus) => void): () => void;
};
