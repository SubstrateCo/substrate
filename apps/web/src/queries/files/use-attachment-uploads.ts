import type { BillingState } from "@substrate/contracts/billing";
import { MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";
import { uploadLimit } from "@substrate/contracts/files/input";
import { ApiError } from "@substrate/contracts/http-result";

import { useQuery } from "@tanstack/react-query";

import { useEffect, useState } from "react";

import {
  transitionAttachmentUpload,
  type AttachmentUploadDraft,
  type AttachmentUploadEvent,
} from "./attachment-upload-machine";
import { uploadAttachment } from "@/api/files/attachments";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { Effect, Fiber, Semaphore } from "effect";

export type AttachmentDraft = Omit<AttachmentUploadDraft, "attempt">;

function createUploads() {
  const slots = Semaphore.makeUnsafe(3);
  const active = new Map<string, Fiber.Fiber<void>>();
  const cancel = (id: string) => {
    const fiber = active.get(id);
    active.delete(id);
    if (fiber) Effect.runFork(Fiber.interrupt(fiber));
  };
  return {
    cancel,
    clear: () => {
      const fibers = [...active.values()];
      active.clear();
      Effect.runFork(Fiber.interruptAll(fibers));
    },
    start(id: string, task: Effect.Effect<void>) {
      cancel(id);
      const fiber = Effect.runFork(slots.withPermit(task));
      active.set(id, fiber);
      fiber.addObserver(() => {
        if (active.get(id) === fiber) active.delete(id);
      });
    },
  };
}

function selectUploadLimit(organization: { billing?: { state: BillingState } | null }) {
  return uploadLimit(organization.billing?.state ?? "trial");
}

export function useUploadLimit(organizationId: string) {
  const organization = useQuery({
    ...currentOrganizationQueryOptions(organizationId),
    enabled: false,
    select: selectUploadLimit,
  });
  return organization.data ?? uploadLimit("trial");
}

export function useAttachmentUploads(limit: ReturnType<typeof uploadLimit>, existingCount = 0) {
  const [items, setItems] = useState<AttachmentUploadDraft[]>([]);
  const [uploads] = useState(createUploads);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => uploads.clear, [uploads]);
  const start = (item: AttachmentUploadDraft) => {
    const update = (event: AttachmentUploadEvent) => {
      setItems((current) =>
        current.map((entry) =>
          entry.id === item.id ? transitionAttachmentUpload(entry, event) : entry,
        ),
      );
    };
    uploads.start(
      item.id,
      Effect.tryPromise({
        try: (signal) =>
          uploadAttachment(item.file, signal, (progress) => {
            if (!signal.aborted) update({ type: "progress", attempt: item.attempt, progress });
          }),
        catch: (cause) => ({ _tag: "UploadFailed" as const, cause }),
      }).pipe(
        Effect.timeout("10 minutes"),
        Effect.match({
          onSuccess: (fileId) => update({ type: "complete", attempt: item.attempt, fileId }),
          onFailure: (failure) => {
            const error = failure._tag === "UploadFailed" ? failure.cause : undefined;
            if (error instanceof ApiError && error.code === "STORAGE_QUOTA_EXCEEDED")
              setError(error.userMessage ?? "The workspace is out of file storage.");
            if (error instanceof ApiError && error.code === "INVALID_INPUT" && error.userMessage)
              setError(error.userMessage);
            update({ type: "fail", attempt: item.attempt });
          },
        }),
      ),
    );
  };
  const add = (files: File[]) => {
    setError(null);
    if (items.length + existingCount + files.length > MAX_ATTACHMENTS) {
      setError("You can attach up to 10 files.");
      return;
    }
    if (files.some((file) => !file.size || file.size > limit.bytes)) {
      setError(`Choose files between 1 byte and ${limit.label} each.`);
      return;
    }
    const added = files.map((file): AttachmentUploadDraft => ({
      id: crypto.randomUUID(),
      file,
      status: "uploading",
      progress: 0,
      attempt: 0,
    }));
    setItems((current) => [...current, ...added]);
    added.forEach(start);
  };
  return {
    limitLabel: limit.label,
    items,
    error,
    add,
    ready: items.length > 0 && items.every((item) => item.status === "ready"),
    fileIds: items.flatMap((item) => (item.fileId ? [item.fileId] : [])),
    remove(id: string) {
      uploads.cancel(id);
      setItems((current) => current.filter((item) => item.id !== id));
    },
    retry(id: string) {
      const item = items.find((entry) => entry.id === id);
      if (!item) return;
      const next = transitionAttachmentUpload(item, { type: "retry" });
      if (next === item) return;
      setItems((current) => current.map((entry) => (entry.id === id ? next : entry)));
      start(next);
    },
    clear() {
      uploads.clear();
      setItems([]);
      setError(null);
    },
  };
}
export type AttachmentUploads = ReturnType<typeof useAttachmentUploads>;
