import { readResult } from "@substrate/contracts/http-result";

import { desktopApi } from "@/api/client";

export function getDesktopRelease(signal?: AbortSignal) {
  return readResult(desktopApi.release.$get({}, { init: { signal } }));
}
