import type {
  ScreenCaptureFailure,
  ScreenCaptureRequest,
} from "@substrate/contracts/desktop/media-ipc";

import type { Video } from "electron";
import { randomUUID } from "node:crypto";

export function stageCaptureSources(
  available: Video[],
  sources: readonly (Video & { thumbnail: { toDataURL(): string } })[],
): ScreenCaptureRequest["sources"] {
  return sources.map(({ id, name, thumbnail }) => {
    // Electron needs only the video identity after the preview is sent to the picker.
    available.push({ id, name });
    return {
      id,
      kind: id.startsWith("screen:") ? "screen" : "window",
      name,
      thumbnail: thumbnail.toDataURL(),
    };
  });
}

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
    if (request) request.sources.length = 0;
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
      if (pending) return undefined;
      const requestId = randomUUID();
      pending = { requestId, frame, sources, current, complete };
      return requestId;
    },
    select(frame: Frame, requestId: string, sourceId: string | null) {
      const request = pending;
      if (!request || request.requestId !== requestId || request.frame !== frame) return false;
      const source = request.sources.find((entry) => entry.id === sourceId);
      request.sources.length = 0;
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
