import { startTranscription } from "./transcription";
import { expect, test } from "bun:test";

test("transcription starts accept only a supported provider", () => {
  const input = {
    organizationId: "org",
    conversationId: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    attachmentId: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    provider: "hex",
  } as const;
  expect(startTranscription.parse(input)).toEqual(input);
  expect(startTranscription.safeParse({ ...input, provider: "unsupported" }).success).toBe(false);
});
