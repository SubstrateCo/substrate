import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useMutation } from "@tanstack/react-query";

import { useEffect, useRef } from "react";

import { filesApi } from "./api";
import { downloadAndShareSignedFile } from "@/api/files/downloads";
import type { QueryScope } from "@/queries/keys";

/**
 * Downloads a library file into private storage, then hands it to the system share sheet, which
 * offers Save to Files and Open in. The web build downloads it instead.
 */
export function useShareFile(scope: QueryScope) {
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  return useMutation({
    retry: false,
    mutationFn: async (record: Pick<LibraryRecord, "entityId" | "name" | "contentType">) => {
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      const { url } = await filesApi.content(scope.organizationId, record.entityId, current.signal);
      await downloadAndShareSignedFile({
        url,
        filename: record.name,
        mimeType: record.contentType ?? undefined,
        scope,
        signal: current.signal,
      });
    },
  });
}
