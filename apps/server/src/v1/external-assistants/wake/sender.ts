import { resolvePublicUrl, type ResolveAddresses } from "../../links/public-url";
import { wakeHttpsOptions } from "./https-options";
import type { WakeRequest } from "./request";
import { Effect } from "effect";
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
    const signal = AbortSignal.timeout(timeoutMs);
    const target = await resolvePublicUrl(wake.url, resolve, signal).catch(() => {
      throw new Error("The wake receiver could not be reached.");
    });
    if (signal.aborted) throw new Error("The wake receiver could not be reached.");
    if (!target) throw new TypeError("The wake host is not public.");
    const body = Buffer.from(wake.body);
    const send = Effect.callback<number, "unreachable">((resume) => {
      const outgoing = https.request(
        target.url,
        wakeHttpsOptions(target, wake, body, signal),
        (response) => {
          resume(Effect.succeed(response.statusCode ?? 0));
          response.destroy();
        },
      );
      outgoing.on("error", () => resume(Effect.fail("unreachable" as const)));
      outgoing.end(body);
      return Effect.sync(() => {
        outgoing.destroy();
      });
    });
    return Effect.runPromise(send, { signal }).catch(() => {
      throw new Error("The wake receiver could not be reached.");
    });
  };
}
