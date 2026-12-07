import { useEffect, useState } from "react";

import { filesApi } from "./api";
import { loadPrivateImage } from "@/api/files/pictures";
import type { QueryScope } from "@/queries/keys";

/**
 * The local URI of a library image's WebP preview, or undefined while it loads or when it fails.
 * The private copy is released when the view unmounts.
 */
export function useFileImage(scope: QueryScope, recordId: string | undefined) {
  const [loaded, setLoaded] = useState<{ key: string; uri?: string }>();
  const key = recordId ? `${scope.userId}:${scope.organizationId}:${recordId}` : undefined;
  const { userId, organizationId } = scope;
  useEffect(() => {
    if (!key || !recordId) return;
    const controller = new AbortController();
    let release: (() => void) | undefined;
    loadPrivateImage(
      filesApi.imageUrl(organizationId, recordId),
      { userId, organizationId },
      controller.signal,
    ).then(
      (file) => {
        if (controller.signal.aborted) return file.release();
        release = file.release;
        setLoaded({ key, uri: file.uri });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ key });
      },
    );
    return () => {
      controller.abort();
      release?.();
    };
  }, [key, recordId, organizationId, userId]);
  const current = key && loaded?.key === key ? loaded : undefined;
  return { uri: current?.uri, failed: !!current && !current.uri };
}
