import type { GoogleProduct } from "@substrate/contracts/integrations/google";

import { parseRetryAfterMs } from "../../shared/retry-after";
import {
  GoogleError,
  GoogleGone,
  GoogleNotFound,
  GoogleRateLimited,
  GoogleReauthRequired,
  GoogleScopeMissing,
  GoogleUnavailable,
} from "./errors";
import { Clock, Duration, Effect, Random, Schedule } from "effect";
import { z } from "zod";

export type GoogleFetch = (url: string, init: RequestInit) => Promise<Response>;

type GoogleJson = string | number | boolean | null | GoogleJson[] | { [key: string]: GoogleJson };

export interface GoogleClient {
  get<T>(url: string | URL, schema: z.ZodType<T>): Effect.Effect<T, GoogleError | z.ZodError>;
  /** Retries only rate limits: Google did not run a rate-limited request. */
  post<T>(
    url: string | URL,
    body: GoogleJson,
    schema: z.ZodType<T>,
  ): Effect.Effect<T, GoogleError | z.ZodError>;
}

interface GoogleClientOptions {
  token: string;
  refreshToken?: () => Promise<string>;
  product: GoogleProduct;
  fetch?: GoogleFetch;
}

const unreachable = () => new GoogleUnavailable("provider_unreachable", "Google is unreachable.");
const withRequestTimeout = Effect.timeoutOrElse({
  duration: 30_000,
  orElse: () => Effect.fail(unreachable()),
});

export const googleMaxRetries = 3;
const backoff = Schedule.exponential(500).pipe(Schedule.setInputType<GoogleError | z.ZodError>());
const maxDelayMs = 30_000;

const scopeReasons = new Set(["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"]);
const rateLimitReasons = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

const reasons = z
  .array(z.object({ reason: z.string().optional() }))
  .default([])
  .transform((entries) => entries.flatMap((entry) => (entry.reason ? [entry.reason] : [])));
/** API errors are objects with reasons; OAuth errors are a bare code such as `invalid_grant`. */
const errorBody = z
  .object({
    error: z.union([
      z.string().transform((code) => ({ code, reasons: [] })),
      z
        .object({ status: z.string().optional(), errors: reasons, details: reasons })
        .transform((error) => ({
          code: error.status ?? null,
          reasons: [...error.errors, ...error.details],
        })),
    ]),
  })
  .transform((body) => body.error)
  .catch({ code: null, reasons: [] });

function assertGoogleApiURL(url: string | URL): URL {
  const parsed = new URL(url);
  const host = parsed.hostname;
  const allowed =
    parsed.protocol === "https:" &&
    parsed.port === "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    (host === "googleapis.com" || host.endsWith(".googleapis.com"));
  if (!allowed) throw new TypeError("Google requests must use an https://*.googleapis.com URL.");
  return parsed;
}

function classifyGoogleFailure(
  product: GoogleProduct,
  response: Response,
  { code, reasons }: z.output<typeof errorBody>,
  now: number,
) {
  const { status } = response;
  const has = (candidates: Set<string>) => reasons.some((reason) => candidates.has(reason));
  if (status === 401 || code === "invalid_grant") return new GoogleReauthRequired();
  if (status === 403 && has(scopeReasons)) return new GoogleScopeMissing(product);
  if (status === 429 || (status === 403 && has(rateLimitReasons)))
    return new GoogleRateLimited(parseRetryAfterMs(response.headers.get("retry-after"), now));
  if (status === 403)
    return new GoogleUnavailable("provider_forbidden", "Google refused the request.", status);
  if (status === 404) return new GoogleNotFound();
  if (status === 410) return new GoogleGone();
  return new GoogleUnavailable(`provider_http_${status}`, "The Google request failed.", status);
}

export function createGoogleClient(options: GoogleClientOptions): GoogleClient {
  const { product, fetch: fetcher = fetch, refreshToken } = options;
  let token = options.token;

  const attempt = Effect.fn("GoogleClient.attempt")(function* <T>(
    method: string,
    url: URL,
    body: GoogleJson | undefined,
    schema: z.ZodType<T>,
  ): Effect.fn.Return<T, GoogleError | z.ZodError> {
    const headers = new Headers({ authorization: `Bearer ${token}`, accept: "application/json" });
    if (body !== undefined) headers.set("content-type", "application/json");
    const { response, json } = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await fetcher(url.toString(), {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          // A redirect could carry the bearer token to another host.
          redirect: "error",
          signal,
        });
        const json = response.status === 204 ? null : await response.json().catch(() => null);
        return { response, json };
      },
      catch: unreachable,
    }).pipe(withRequestTimeout);
    if (!response.ok) {
      const now = yield* Clock.currentTimeMillis;
      return yield* Effect.fail(
        classifyGoogleFailure(product, response, errorBody.parse(json), now),
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) return yield* Effect.fail(parsed.error);
    return parsed.data;
  });

  const request = Effect.fn("GoogleClient.request")(function* <T>(
    method: string,
    target: string | URL,
    body: GoogleJson | undefined,
    schema: z.ZodType<T>,
  ): Effect.fn.Return<T, GoogleError | z.ZodError> {
    const url = assertGoogleApiURL(target);
    let refreshed = false;
    const policy = backoff.pipe(
      Schedule.while(({ input: error, attempt: count }) => {
        if (error instanceof GoogleReauthRequired) return refreshToken !== undefined;
        if (count > googleMaxRetries) return false;
        if (error instanceof GoogleRateLimited) return (error.retryAfterMs ?? 0) <= maxDelayMs;
        return method === "GET" && error instanceof GoogleUnavailable && (error.status ?? 0) >= 500;
      }),
      Schedule.modifyDelay(({ input: error, duration }) =>
        Effect.gen(function* () {
          if (error instanceof GoogleReauthRequired && refreshToken) {
            if (refreshed)
              return yield* Effect.fail(
                new GoogleUnavailable(
                  "provider_unauthorized",
                  "Google rejected the refreshed token.",
                  401,
                ),
              );
            refreshed = true;
            token = yield* Effect.tryPromise({
              try: () => refreshToken(),
              catch: (error) => {
                if (error instanceof GoogleError) return error;
                throw error;
              },
            }).pipe(withRequestTimeout);
            return Duration.zero;
          }
          const requested = error instanceof GoogleRateLimited ? (error.retryAfterMs ?? 0) : 0;
          const step = Math.min(maxDelayMs, Duration.toMillis(duration));
          return Math.max(requested, step * (0.5 + (yield* Random.next) / 2));
        }),
      ),
    );
    return yield* attempt(method, url, body, schema).pipe(Effect.retry(policy));
  });

  return {
    get: (url, schema) => request("GET", url, undefined, schema),
    post: (url, body, schema) => request("POST", url, body, schema),
  };
}
