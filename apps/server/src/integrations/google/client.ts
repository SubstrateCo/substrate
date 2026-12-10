import type { GoogleProduct } from "@substrate/contracts/integrations/google";

import {
  GoogleError,
  GoogleGone,
  GoogleNotFound,
  GoogleRateLimited,
  GoogleReauthRequired,
  GoogleScopeMissing,
  GoogleUnavailable,
} from "./errors";
import { Cause, Clock, Duration, Effect, Schedule } from "effect";
import { z } from "zod";

export type GoogleFetch = (url: string, init: RequestInit) => Promise<Response>;

type GoogleJson = string | number | boolean | null | GoogleJson[] | { [key: string]: GoogleJson };

export interface GoogleClient {
  get<T>(url: string | URL, schema: z.ZodType<T>): Promise<T>;
  /** Retries only rate limits: Google did not run a rate-limited request. */
  post<T>(url: string | URL, body: GoogleJson, schema: z.ZodType<T>): Promise<T>;
}

export interface GoogleClientEffect {
  get<T>(url: string | URL, schema: z.ZodType<T>): Effect.Effect<T, GoogleError | z.ZodError>;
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
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const requestTimeoutMs = 30_000;
export const googleMaxRetries = 3;
const baseDelayMs = 500;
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

interface GoogleFailure {
  status: number;
  retryAfter: string | null;
  code: string | null;
  reasons: string[];
}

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

/** `Retry-After` in seconds or as an HTTP date. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function classifyGoogleFailure(product: GoogleProduct, failure: GoogleFailure, now: number) {
  const { status } = failure;
  const has = (candidates: Set<string>) => failure.reasons.some((reason) => candidates.has(reason));
  if (status === 401 || failure.code === "invalid_grant") return new GoogleReauthRequired();
  if (status === 403 && has(scopeReasons)) return new GoogleScopeMissing(product);
  if (status === 429 || (status === 403 && has(rateLimitReasons)))
    return new GoogleRateLimited(retryAfterMs(failure.retryAfter, now));
  if (status === 403)
    return new GoogleUnavailable("provider_forbidden", "Google refused the request.", status);
  if (status === 404) return new GoogleNotFound();
  if (status === 410) return new GoogleGone();
  return new GoogleUnavailable(`provider_http_${status}`, "The Google request failed.", status);
}

function retryable(error: GoogleError, method: string) {
  if (error instanceof GoogleRateLimited) return true;
  const serverError = error instanceof GoogleUnavailable && (error.status ?? 0) >= 500;
  return serverError && method === "GET";
}

function retryDelay(error: GoogleError, retry: number, random: () => number) {
  const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** retry) * (0.5 + random() / 2);
  const requested = error instanceof GoogleRateLimited ? (error.retryAfterMs ?? 0) : 0;
  return Math.max(backoff, requested);
}

export function createGoogleClient(options: GoogleClientOptions): GoogleClient {
  const client = createGoogleClientEffect(options);
  return {
    get: (url, schema) => Effect.runPromise(client.get(url, schema)),
    post: (url, body, schema) => Effect.runPromise(client.post(url, body, schema)),
  };
}

export function createGoogleClientEffect(options: GoogleClientOptions): GoogleClientEffect {
  const { product, fetch: fetcher = fetch, refreshToken, sleep, random = Math.random } = options;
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
      catch: () => new GoogleUnavailable("provider_unreachable", "Google is unreachable."),
    }).pipe(
      Effect.timeoutOrElse({
        duration: requestTimeoutMs,
        orElse: () =>
          Effect.fail(new GoogleUnavailable("provider_unreachable", "Google is unreachable.")),
      }),
    );
    if (!response.ok) {
      const now = yield* Clock.currentTimeMillis;
      return yield* Effect.fail(
        classifyGoogleFailure(
          product,
          {
            status: response.status,
            retryAfter: response.headers.get("retry-after"),
            ...errorBody.parse(json),
          },
          now,
        ),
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
    const policy = Schedule.fromStepWithMetadata(
      Effect.succeed(
        Effect.fnUntraced(function* ({
          input: error,
          attempt: count,
        }: Schedule.InputMetadata<GoogleError | z.ZodError>) {
          // Refresh consumes an attempt, but is allowed once even after HTTP retries run out.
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
              catch: (error) => error,
            }).pipe(
              Effect.catch((error) =>
                error instanceof GoogleError ? Effect.fail(error) : Effect.die(error),
              ),
            );
            return [undefined, Duration.zero] satisfies [void, Duration.Duration];
          }
          const retry = count - 1;
          if (
            retry >= googleMaxRetries ||
            !(error instanceof GoogleError) ||
            !retryable(error, method)
          )
            return yield* Cause.done();
          const delay = retryDelay(error, retry, random);
          if (delay > maxDelayMs) return yield* Cause.done();
          if (sleep) {
            yield* Effect.promise(() => sleep(delay));
            return [undefined, Duration.zero] satisfies [void, Duration.Duration];
          }
          return [undefined, Duration.millis(delay)] satisfies [void, Duration.Duration];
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
