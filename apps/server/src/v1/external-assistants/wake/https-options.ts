import { pinnedRequestOptions, type PublicTarget } from "../../links/public-url";
import type { WakeRequest } from "./request";
import type { RequestOptions } from "node:https";

export function wakeHttpsOptions(
  target: PublicTarget,
  wake: WakeRequest,
  body: Buffer,
  signal: AbortSignal,
): RequestOptions {
  return {
    method: "POST",
    ...pinnedRequestOptions(target, signal),
    headers: {
      ...wake.headers,
      "content-length": String(body.length),
      "accept-encoding": "identity",
      "user-agent": "Substrate-Wake/1.0",
    },
  };
}
