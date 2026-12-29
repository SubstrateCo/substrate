import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";
import type { messageAttachmentRequest } from "@substrate/contracts/files/attachments";
import { MAX_TRANSCRIPTION_BYTES } from "@substrate/contracts/files/transcription";
import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useLayoutEffect, useRef } from "react";

import { api } from "@/api/client";
import type { listTaskSourceAttachments } from "@/api/files/attachments";
import { preferences } from "@/lib/device-preferences";
import { audioToWav } from "@/lib/voice/audio-wav";
import { queryKeys } from "@/queries/keys";
import type { z } from "zod";

export type TranscriptionTarget = z.output<typeof messageAttachmentRequest>;
type TaskSourceAttachments = Awaited<ReturnType<typeof listTaskSourceAttachments>>;

export function useTranscribeAttachment(
  target: TranscriptionTarget,
  bridge: DictationAPI,
  size: number,
) {
  const client = useQueryClient();
  const active = useRef<Map<string, AbortController> | null>(null);
  useLayoutEffect(() => {
    const operations = new Map<string, AbortController>();
    active.current = operations;
    return () => {
      active.current = null;
      for (const [id, controller] of operations) {
        controller.abort();
        void bridge.cancel({ id }).catch(() => {
          console.warn("Could not cancel the desktop transcription.");
        });
      }
    };
  }, [bridge]);
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.messaging(target.organizationId) }),
      client.invalidateQueries({ queryKey: queryKeys.tasks(target.organizationId) }),
      client.invalidateQueries({
        queryKey: queryKeys.recordAttachments(target.organizationId),
        predicate: ({ queryKey, state }) => {
          if (queryKey.at(-2) !== "source") return false;
          // SAFETY: only taskSourceAttachmentsOptions uses the source suffix under record attachments.
          const data = state.data as TaskSourceAttachments | undefined;
          return data?.source?.messageId === target.messageId;
        },
      }),
    ]);
  return useMutation({
    meta: { errorMessage: "Couldn’t transcribe this audio." },
    mutationFn: async () => {
      const operations = active.current;
      if (!operations) return;
      if (size > MAX_TRANSCRIPTION_BYTES)
        throw new Error("Choose audio under 64 MB to transcribe with Hex.");
      await transcribeAttachment(target, bridge, operations, refresh);
    },
  });
}

async function transcribeAttachment(
  target: TranscriptionTarget,
  bridge: DictationAPI,
  operations: Map<string, AbortController>,
  refresh: () => Promise<void[]>,
) {
  const requestId = crypto.randomUUID();
  const controller = new AbortController();
  operations.set(requestId, controller);
  let started = false;
  try {
    const claimed = await readResult(
      api.files.attachments.messages.transcription.$post(
        {
          json: { ...target, provider: preferences.transcriptionProvider.read(), requestId },
        },
        { init: { signal: controller.signal } },
      ),
    );
    started = claimed.started;
    if (!started) return;
    void refresh();
    const response = await api.files.attachments.messages.content.$get(
      { query: target },
      { init: { signal: controller.signal } },
    );
    if (!response.ok) throw new Error("This audio is no longer available.");
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_TRANSCRIPTION_BYTES)
      throw new Error("Choose audio under 64 MB to transcribe with Hex.");
    const wav = await audioToWav(bytes);
    controller.signal.throwIfAborted();
    const text = await bridge.transcribe({ id: requestId, audio: wav });
    controller.signal.throwIfAborted();
    await readResult(
      api.files.attachments.messages.transcription.$put(
        {
          json: { ...target, requestId, text },
        },
        { init: { signal: controller.signal } },
      ),
    );
  } catch (error) {
    if (started)
      await readResult(
        api.files.attachments.messages.transcription.$put({
          json: { ...target, requestId, text: null },
        }),
      ).catch(() => {
        console.warn("Could not release the transcription claim.");
      });
    if (!controller.signal.aborted) throw error;
  } finally {
    operations.delete(requestId);
    await refresh();
  }
}
