import { MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";
import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { ApiError } from "@substrate/contracts/http-result";

import { useEffect, useRef, useState } from "react";

import {
  transitionAttachmentUpload,
  type AttachmentUploadDraft,
  type AttachmentUploadEvent,
} from "./attachment-upload-machine";
import { uploadAttachment } from "@/api/files/attachments";

export type AttachmentDraft = Omit<AttachmentUploadDraft, "attempt">;

export function useAttachmentUploads(existingCount = 0) {
  const [items, setItems] = useState<AttachmentUploadDraft[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const controller of active.values()) controller.abort();
    };
  }, []);
  const start = (item: AttachmentUploadDraft) => {
    controllers.current.get(item.id)?.abort();
    const controller = new AbortController();
    controllers.current.set(item.id, controller);
    const isCurrent = () =>
      !controller.signal.aborted && controllers.current.get(item.id) === controller;
    const update = (event: AttachmentUploadEvent) => {
      if (isCurrent())
        setItems((current) =>
          current.map((entry) =>
            entry.id === item.id ? transitionAttachmentUpload(entry, event) : entry,
          ),
        );
    };
    void uploadAttachment(item.file, controller.signal, (progress) =>
      update({ type: "progress", attempt: item.attempt, progress }),
    )
      .then((fileId) => update({ type: "complete", attempt: item.attempt, fileId }))
      .catch((error: Error) => {
        // A retry cannot help until files are deleted, so say why instead of "Upload failed".
        if (isCurrent() && error instanceof ApiError && error.code === "STORAGE_QUOTA_EXCEEDED")
          setError(error.userMessage ?? "The workspace is out of file storage.");
        update({ type: "fail", attempt: item.attempt });
      })
      .finally(() => {
        if (controllers.current.get(item.id) === controller) controllers.current.delete(item.id);
      });
  };
  const add = (files: File[]) => {
    setError(null);
    if (items.length + existingCount + files.length > MAX_ATTACHMENTS) {
      setError("You can attach up to 10 files.");
      return;
    }
    if (files.some((file) => !file.size || file.size > MAX_FILE_BYTES)) {
      setError("Choose files between 1 byte and 5 MiB each.");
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
    items,
    error,
    add,
    ready: items.length > 0 && items.every((item) => item.status === "ready"),
    fileIds: items.flatMap((item) => (item.fileId ? [item.fileId] : [])),
    remove(id: string) {
      controllers.current.get(id)?.abort();
      controllers.current.delete(id);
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
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
      setItems([]);
      setError(null);
    },
  };
}
export type AttachmentUploads = ReturnType<typeof useAttachmentUploads>;
