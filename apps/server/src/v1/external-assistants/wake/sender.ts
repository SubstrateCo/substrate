import { resolvePublicUrl, type ResolveAddresses } from "../../links/public-url";
import type { WakeRequest } from "./request";
import * as https from "node:https";

const timeoutMs = 10_000;

/** Sends one wake and returns the receiver's HTTP status. Throws when it cannot be reached. */
export type SendWake = (request: WakeRequest) => Promise<number>;

/** Why a wake URL cannot be used, in the owner's words; null when it can. */
export async function unusableWakeUrl(url: string, resolve?: ResolveAddresses) {
  if (!url.startsWith("https://")) return "Use the webhook's https:// URL.";
  if (!(await resolvePublicUrl(url, resolve)))
    return "This URL does not lead to a public server. Copy the webhook URL from the routine again.";
  return null;
}

/**
 * POSTs a wake to a public HTTPS host only. Like the client metadata fetch, it checks that every
 * DNS answer is a public address and connects to the address it checked, so DNS cannot move the
 * request to a private one. It follows no redirect, waits at most 10 s, and reads no response
 * body: only the status counts. Errors carry no URL, header or body.
 */
export function createWakeSender(resolve?: ResolveAddresses): SendWake {
  return async (wake) => {
    if (!wake.url.startsWith("https://")) throw new TypeError("Wakes use HTTPS.");
    const target = await resolvePublicUrl(wake.url, resolve);
    if (!target) throw new TypeError("The wake host is not public.");
    const body = Buffer.from(wake.body);
    return new Promise<number>((resolveStatus, reject) => {
      const outgoing = https.request(
        target.url,
        {
          method: "POST",
          agent: false,
          signal: AbortSignal.timeout(timeoutMs),
          maxHeaderSize: 16 * 1024,
          family: target.address.family,
          lookup: (_hostname, _options, callback) => {
            callback(null, target.address.address, target.address.family);
          },
          headers: {
            ...wake.headers,
            "content-length": String(body.length),
            "accept-encoding": "identity",
            "user-agent": "Substrate-Wake/1.0",
          },
        },
        (response) => {
          resolveStatus(response.statusCode ?? 0);
          response.destroy();
        },
      );
      outgoing.on("error", () => reject(new Error("The wake receiver could not be reached.")));
      outgoing.end(body);
    });
  };
}
