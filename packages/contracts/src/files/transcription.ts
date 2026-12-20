import { messageAttachmentRequest } from "./attachments.ts";
import { z } from "zod";

export const transcriptionProvider = z.enum(["hex"]);
export const MAX_TRANSCRIPTION_BYTES = 64 * 1024 * 1024;
export const MAX_VOICE_SECONDS = 5 * 60;
export const transcriptionLeaseMs = 10 * 60_000;
export const transcription = z.object({
  id: z.uuid(),
  provider: transcriptionProvider,
  status: z.enum(["processing", "completed", "failed"]),
  requestedAt: z.string(),
  text: z.string().max(100_000).nullable(),
});
export type Transcription = z.output<typeof transcription>;
export const startTranscription = messageAttachmentRequest.extend({
  provider: transcriptionProvider,
  requestId: z.uuid(),
});
export const finishTranscription = messageAttachmentRequest.extend({
  requestId: z.uuid(),
  text: z.string().trim().max(100_000).nullable(),
});
