import { useMutation } from "@tanstack/react-query";

import { useState } from "react";

import { useFilesWrite } from "./queries";
import { uploadFile, type UploadFile } from "@/api/files/uploads";
import { newRequestId } from "@/features/records/format";
import type { QueryScope } from "@/queries/keys";

/**
 * Uploads picked files one after another into a folder, or into My files at the root, and saves
 * each to the library. `progress` counts the files done so far while it runs.
 */
export function useFileUploads(scope: QueryScope, folderId: string | undefined) {
  const write = useFilesWrite(scope);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const mutation = useMutation({
    retry: false,
    mutationFn: async (files: UploadFile[]) => {
      setProgress({ done: 0, total: files.length });
      try {
        for (const [index, file] of files.entries()) {
          const fileId = await uploadFile(file);
          await write.save.mutateAsync({
            requestId: newRequestId(),
            file: { type: "uploaded_file", fileId },
            parentFolderId: folderId ?? null,
            overwrite: false,
          });
          setProgress({ done: index + 1, total: files.length });
        }
      } finally {
        setProgress(null);
      }
      return files.length;
    },
  });
  return { ...mutation, progress };
}
