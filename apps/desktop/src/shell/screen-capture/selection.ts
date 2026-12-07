import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media-ipc";

import { randomUUID } from "node:crypto";

export function createScreenCaptureSelection<Frame, Source extends { id: string }>() {
  let pending:
    | {
        requestId: string;
        frame: Frame;
        sources: Source[];
        current(): boolean;
        complete(source: Source | undefined, failure?: ScreenCaptureFailure): void;
      }
    | undefined;
  function cancel(failure: ScreenCaptureFailure = "interrupted") {
    const request = pending;
    pending = undefined;
    request?.complete(undefined, failure);
  }
  return {
    cancel,
    begin(
      frame: Frame,
      sources: Source[],
      current: () => boolean,
      complete: (source: Source | undefined, failure?: ScreenCaptureFailure) => void,
    ) {
      // A second request cannot silently replace the user's open source picker.
      if (pending) return undefined;
      const requestId = randomUUID();
      pending = { requestId, frame, sources, current, complete };
      return requestId;
    },
    select(frame: Frame, requestId: string, sourceId: string | null) {
      const request = pending;
      if (!request || request.requestId !== requestId || request.frame !== frame) return false;
      const source = request.sources.find((entry) => entry.id === sourceId);
      pending = undefined;
      if (!request.current() || (sourceId !== null && !source)) {
        request.complete(undefined, request.current() ? "invalid-source" : "interrupted");
        return false;
      }
      request.complete(source, sourceId === null ? "cancelled" : undefined);
      return true;
    },
  };
}
