import { MAX_TRANSCRIPTION_BYTES } from "../../files/transcription.ts";
import type { BridgeAPI } from "../ipc.ts";
import { z } from "zod";

export const channel = "substrate:dictation";
export const statusChannel = "substrate:dictation:status";
const dictationStatus = z.object({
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
  transcribe: {
    input: operation.extend({
      audio: z
        .instanceof(Uint8Array)
        .refine(
          (audio) => audio.byteLength > 44 && audio.byteLength <= MAX_TRANSCRIPTION_BYTES,
          "Choose an audio clip under 64 MB.",
        ),
    }),
    output: z.string().max(100_000),
  },
};
export type DictationAPI = BridgeAPI<typeof methods> & {
  onChange(callback: (status: DictationStatus) => void): () => void;
};
