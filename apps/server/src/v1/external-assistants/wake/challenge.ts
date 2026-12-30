import { resolvePublicUrl, type ResolveAddresses } from "../../links/public-url";
import { wakeHttpsOptions } from "./https-options";
import type { WakeRequest } from "./request";
import { standardWebhookHeaders } from "./standard-webhooks";
import { Effect } from "effect";
import { randomBytes, timingSafeEqual } from "node:crypto";
import * as https from "node:https";
import { z } from "zod";

/** The challenge waits this long at most: it runs inside the client's `events/subscribe`. */
const timeoutMs = 5_000;
/** The echo is one short JSON object; a longer answer is a failure, and is not read on. */
const answerLimit = 1024;

/** The callback did not answer in time. */
export class CallbackTimeout extends Error {
  constructor() {
    super("The callback did not answer in time.");
    this.name = "CallbackTimeout";
  }
}

type WakeAnswer = { status: number; body: string };

/** One POST and the receiver's answer. Throws when it cannot be reached in time. */
export type PostWake = (request: WakeRequest) => Promise<WakeAnswer>;

/**
 * POSTs to a public HTTPS host only, as the wake sender does: every DNS answer must be public,
 * the request goes to the address that was checked, and no redirect is followed. Unlike a wake,
 * it reads the answer, up to 1 KiB. Errors carry no URL, header or body.
 */
export function createWakePoster(resolve?: ResolveAddresses): PostWake {
  return async (wake) => {
    if (!wake.url.startsWith("https://")) throw new TypeError("Callbacks use HTTPS.");
    const signal = AbortSignal.timeout(timeoutMs);
    const target = await resolvePublicUrl(wake.url, resolve, signal).catch(() => {
      if (signal.aborted) throw new CallbackTimeout();
      throw new Error("The callback could not be reached.");
    });
    if (signal.aborted) throw new CallbackTimeout();
    if (!target) throw new TypeError("The callback host is not public.");
    const body = Buffer.from(wake.body);
    const answerFailed = new Error("The callback answer failed.");
    const post = Effect.callback<WakeAnswer, Error>((resume) => {
      const outgoing = https.request(
        target.url,
        wakeHttpsOptions(target, wake, body, signal),
        (response) => {
          const answer = Buffer.alloc(answerLimit);
          let size = 0;
          const done = (body: string) => {
            resume(Effect.succeed({ status: response.statusCode ?? 0, body }));
            response.destroy();
          };
          response.on("error", () => resume(Effect.fail(answerFailed)));
          if (Number(response.headers["content-length"]) > answerLimit) return done("");
          response.on("data", (chunk: Buffer) => {
            if (size + chunk.length > answerLimit) return done("");
            answer.set(chunk, size);
            size += chunk.length;
          });
          response.once("end", () => done(answer.toString("utf8", 0, size)));
        },
      );
      outgoing.on("error", (error) => resume(Effect.fail(error)));
      outgoing.end(body);
      return Effect.sync(() => {
        outgoing.destroy();
      });
    });
    return Effect.runPromise(post, { signal }).catch((error: unknown) => {
      if (signal.aborted) throw new CallbackTimeout();
      if (error === answerFailed) throw answerFailed;
      throw new Error("The callback could not be reached.");
    });
  };
}

/** Why a callback failed verification, as the spec's `lastError` categories name it. */
export type CallbackFailure =
  | "challenge_failed"
  | "timeout"
  | "connection_refused"
  | "http_4xx"
  | "http_5xx";

const echo = z.object({ challenge: z.string() });

/**
 * Proves that the callback wants these deliveries before any is sent: POSTs a signed
 * `{"type":"verification","challenge":<nonce>}` and requires a 2xx that echoes the nonce, compared
 * in constant time. The nonce is fresh, single-use and random. Null when verified.
 */
export async function verifyCallback(
  post: PostWake,
  callback: { url: string; secret: string; subscriptionId: string },
): Promise<CallbackFailure | null> {
  const challenge = randomBytes(24).toString("base64url");
  const body = JSON.stringify({ type: "verification", challenge });
  const id = `msg_verification_${randomBytes(12).toString("hex")}`;
  let answer;
  try {
    answer = await post({
      url: callback.url,
      headers: {
        ...standardWebhookHeaders(callback.secret, id, body),
        "content-type": "application/json",
        "x-mcp-subscription-id": callback.subscriptionId,
      },
      body,
    });
  } catch (error) {
    // Only the category leaves this function: never the URL, the secret or an answer.
    return error instanceof CallbackTimeout ? "timeout" : "connection_refused";
  }
  if (answer.status >= 500) return "http_5xx";
  if (answer.status < 200 || answer.status >= 300) return "http_4xx";
  let echoed: string | undefined;
  try {
    echoed = echo.safeParse(JSON.parse(answer.body)).data?.challenge;
  } catch {
    return "challenge_failed";
  }
  const expected = Buffer.from(challenge);
  const received = Buffer.from(echoed ?? "");
  if (received.length !== expected.length || !timingSafeEqual(received, expected))
    return "challenge_failed";
  return null;
}
