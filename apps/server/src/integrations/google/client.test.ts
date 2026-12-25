import { parseRetryAfterMs } from "../../shared/retry-after";
import { createGoogleClient, googleMaxRetries, type GoogleFetch } from "./client";
import {
  GoogleError,
  GoogleGone,
  GoogleNotFound,
  GoogleRateLimited,
  GoogleReauthRequired,
  GoogleScopeMissing,
  GoogleUnavailable,
} from "./errors";
import { describe, expect, test } from "bun:test";
import { Clock, Effect, Fiber, Random } from "effect";
import { TestClock } from "effect/testing";
import { z } from "zod";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Reply = { status?: number; body?: Json; headers?: Record<string, string> } | "network";

const url = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const json = z.json();

function client(
  replies: Reply[],
  options: { random?: () => number; refreshToken?: () => Promise<string> } = {},
) {
  const requests: { url: string; init: RequestInit }[] = [];
  const delays: number[] = [];
  let previous: number | undefined;
  let now = () => 0;
  const fetch: GoogleFetch = async (target, init) => {
    requests.push({ url: target, init });
    const time = now();
    if (previous !== undefined && time > previous) delays.push(time - previous);
    previous = time;
    const reply = replies.shift();
    if (!reply) throw new Error("No more fixture replies.");
    if (reply === "network") throw new TypeError("fetch failed");
    return Response.json(reply.body ?? null, {
      status: reply.status ?? 200,
      headers: reply.headers,
    });
  };
  const google = createGoogleClient({
    token: "secret-token",
    product: "calendar",
    fetch,
    refreshToken: options.refreshToken,
  });
  const timed = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      now = () => clock.currentTimeMillisUnsafe();
      const fiber = yield* Effect.forkChild(work);
      yield* TestClock.adjust(150_000);
      return yield* Fiber.join(fiber);
    }).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextDoubleUnsafe: options.random ?? (() => 0.5),
        nextIntUnsafe: () => 0,
      }),
    );
  return {
    google: {
      get: <T>(target: string | URL, schema: z.ZodType<T>) => timed(google.get(target, schema)),
      post: <T>(target: string | URL, body: Json, schema: z.ZodType<T>) =>
        timed(google.post(target, body, schema)),
    },
    requests,
    delays,
  };
}

async function failure<A, E>(effect: Effect.Effect<A, E>) {
  try {
    await Effect.runPromise(effect);
  } catch (error) {
    return error;
  }
  throw new Error("Expected a failure.");
}

const reasons = (...values: string[]) => ({
  error: { errors: values.map((reason) => ({ reason })) },
});

test("a rejected access token refreshes once and retries with the new token", async () => {
  const tokens: (string | null)[] = [];
  let refreshes = 0;
  const google = createGoogleClient({
    token: "expired",
    product: "calendar",
    refreshToken: async () => {
      refreshes++;
      return "fresh";
    },
    fetch: async (_url, init) => {
      tokens.push(new Headers(init.headers).get("authorization"));
      return tokens.length === 1
        ? Response.json(reasons("authError"), { status: 401 })
        : Response.json({ calendars: ["work"] });
    },
  });
  expect(await Effect.runPromise(google.get(url, json))).toEqual({ calendars: ["work"] });
  expect(tokens).toEqual(["Bearer expired", "Bearer fresh"]);
  expect(refreshes).toBe(1);
});

test("a second 401 after refresh stays retryable and cannot loop or demand reconnect", async () => {
  let requests = 0;
  let refreshes = 0;
  const google = createGoogleClient({
    token: "expired",
    product: "calendar",
    refreshToken: async () => {
      refreshes++;
      return "fresh";
    },
    fetch: async () => {
      requests++;
      return Response.json(reasons("authError"), { status: 401 });
    },
  });
  expect(await failure(google.get(url, json))).toMatchObject({
    errorCode: "provider_unauthorized",
  });
  expect(requests).toBe(2);
  expect(refreshes).toBe(1);
});

test("a 401 recovery preserves the difference between a refresh outage and a revoked grant", async () => {
  for (const error of [
    new GoogleUnavailable("credential_unavailable", "Unavailable."),
    new GoogleReauthRequired(),
  ]) {
    let requests = 0;
    const google = createGoogleClient({
      token: "expired",
      product: "calendar",
      refreshToken: async () => {
        throw error;
      },
      fetch: async () => {
        requests++;
        return Response.json(reasons("authError"), { status: 401 });
      },
    });
    expect(await failure(google.get(url, json))).toBe(error);
    expect(requests).toBe(1);
  }
});

test("unexpected refresh errors remain defects and do not trigger another HTTP attempt", async () => {
  const cause = new TypeError("Unexpected refresh implementation error.");
  let requests = 0;
  const google = createGoogleClient({
    token: "expired",
    product: "calendar",
    refreshToken: async () => {
      throw cause;
    },
    fetch: async () => {
      requests++;
      return Response.json({}, { status: 401 });
    },
  });
  const failure = await Effect.runPromise(Effect.result(google.get(url, json))).catch(
    (error) => error,
  );
  expect(failure).toBe(cause);
  expect(requests).toBe(1);
});

describe("Google failures", () => {
  const classify = async (reply: Exclude<Reply, "network">) => {
    const error = await failure(
      client(Array(googleMaxRetries + 1).fill(reply)).google.get(url, json),
    );
    if (!(error instanceof GoogleError)) throw error;
    return error;
  };

  test("classify by status and Google's reasons, without the response body", async () => {
    expect(await classify({ status: 401, body: reasons("authError") })).toBeInstanceOf(
      GoogleReauthRequired,
    );
    expect(await classify({ status: 400, body: { error: "invalid_grant" } })).toBeInstanceOf(
      GoogleReauthRequired,
    );
    for (const body of [
      reasons("insufficientPermissions"),
      {
        error: {
          status: "PERMISSION_DENIED",
          details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
        },
      },
    ]) {
      const missing = await classify({ status: 403, body });
      expect(missing).toBeInstanceOf(GoogleScopeMissing);
      expect(missing).toMatchObject({ product: "calendar", errorCode: "calendar_scope_missing" });
    }
    for (const reply of [
      { status: 403, body: reasons("rateLimitExceeded") },
      { status: 403, body: reasons("userRateLimitExceeded") },
      { status: 429, body: null },
    ])
      expect(await classify(reply)).toBeInstanceOf(GoogleRateLimited);
    expect(await classify({ status: 403, body: reasons("forbidden") })).toMatchObject({
      errorCode: "provider_forbidden",
    });
    expect(await classify({ status: 404, body: reasons("notFound") })).toBeInstanceOf(
      GoogleNotFound,
    );
    expect(await classify({ status: 410, body: reasons("fullSyncRequired") })).toBeInstanceOf(
      GoogleGone,
    );
    const outage = await classify({ status: 503, body: "<html>down</html>" });
    expect(outage).toBeInstanceOf(GoogleUnavailable);
    expect(outage).toMatchObject({ errorCode: "provider_http_503", status: 503 });
  });

  test("never carry the token or the body in the error", async () => {
    const error = await classify({ status: 500, body: { error: { message: "secret-body" } } });
    const text = `${String(error)} ${JSON.stringify(error)} ${error.stack ?? ""}`;
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("secret-body");
  });

  test("an unreachable Google is unavailable and not retried", async () => {
    const { google, requests } = client(["network"]);
    expect(await failure(google.get(url, json))).toMatchObject({
      errorCode: "provider_unreachable",
    });
    expect(requests).toHaveLength(1);
  });
});

describe("Google requests", () => {
  test("send the bearer token and return parsed JSON", async () => {
    const { google, requests } = client([{ body: { items: [] } }]);
    expect(await Effect.runPromise(google.get(url, json))).toEqual({ items: [] });
    const headers = new Headers(requests[0]?.init.headers);
    expect(headers.get("authorization")).toBe("Bearer secret-token");
    expect(requests[0]?.init.method).toBe("GET");
    expect(requests[0]?.init.redirect).toBe("error");
  });

  test("a response that does not match the caller's schema is rejected", async () => {
    const { google, requests, delays } = client([{ body: { items: "not a list" } }]);
    const page = z.object({ items: z.array(z.string()) });
    expect(await failure(google.get(url, page))).toBeInstanceOf(z.ZodError);
    expect(requests).toHaveLength(1);
    expect(delays).toEqual([]);
  });

  test("post a JSON body", async () => {
    const { google, requests } = client([{ body: { id: "created" } }]);
    expect(await Effect.runPromise(google.post(url, { title: "x" }, json))).toEqual({
      id: "created",
    });
    expect(requests[0]?.init).toMatchObject({ method: "POST", body: '{"title":"x"}' });
    expect(new Headers(requests[0]?.init.headers).get("content-type")).toBe("application/json");
  });

  test("only reach https Google API hosts", async () => {
    for (const target of [
      "http://www.googleapis.com/calendar/v3",
      "https://googleapis.com.example.test/calendar/v3",
      "https://evilgoogleapis.com/x",
      "https://www.googleapis.com:8443/x",
      "https://user@www.googleapis.com/x",
      "https://accounts.google.com/o/oauth2/token",
    ]) {
      const { google, requests } = client([{ body: {} }]);
      expect(await failure(google.get(target, json))).toBeInstanceOf(TypeError);
      expect(requests).toEqual([]);
    }
    const { google } = client([{ body: {} }, { body: {} }]);
    expect(
      await Effect.runPromise(
        google.get("https://gmail.googleapis.com/gmail/v1/users/me/profile", json),
      ),
    ).toEqual({});
    expect(await Effect.runPromise(google.get("https://googleapis.com/x", json))).toEqual({});
  });
});

describe("Google retries", () => {
  test("rate limits and server errors back off exponentially with jitter, then succeed", async () => {
    const { google, requests, delays } = client([
      { status: 429 },
      { status: 503 },
      { status: 403, body: reasons("userRateLimitExceeded") },
      { body: { ok: true } },
    ]);
    expect(await Effect.runPromise(google.get(url, json))).toEqual({ ok: true });
    expect(requests).toHaveLength(4);
    expect(delays).toEqual([375, 750, 1500]);
  });

  test("jitter stays between half and all of the step", async () => {
    const low = client([{ status: 500 }, { body: {} }], { random: () => 0 });
    const high = client([{ status: 500 }, { body: {} }], { random: () => 1 });
    await Effect.runPromise(low.google.get(url, json));
    await Effect.runPromise(high.google.get(url, json));
    expect([...low.delays, ...high.delays]).toEqual([250, 500]);
  });

  test("give up after the bounded retries with the last error", async () => {
    const { google, requests, delays } = client(Array(googleMaxRetries + 1).fill({ status: 500 }));
    expect(await failure(google.get(url, json))).toMatchObject({ errorCode: "provider_http_500" });
    expect(requests).toHaveLength(googleMaxRetries + 1);
    expect(delays).toHaveLength(googleMaxRetries);
  });

  test("token refresh consumes an attempt without resetting the backoff or retry budget", async () => {
    let refreshes = 0;
    const { google, requests, delays } = client(
      [{ status: 503 }, { status: 401 }, { status: 429 }, { status: 500 }, { body: {} }],
      {
        refreshToken: async () => {
          refreshes++;
          return "fresh";
        },
      },
    );
    expect(await failure(google.get(url, json))).toMatchObject({ errorCode: "provider_http_500" });
    expect(requests).toHaveLength(4);
    expect(delays).toEqual([375, 1500]);
    expect(refreshes).toBe(1);
    expect(new Headers(requests[2]?.init.headers).get("authorization")).toBe("Bearer fresh");
  });

  test("a first 401 on the last attempt can still refresh once", async () => {
    const { google, requests, delays } = client(
      [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 401 }, { body: {} }],
      { refreshToken: async () => "fresh" },
    );
    expect(await Effect.runPromise(google.get(url, json))).toEqual({});
    expect(requests).toHaveLength(5);
    expect(delays).toEqual([375, 750, 1500]);
    expect(new Headers(requests[4]?.init.headers).get("authorization")).toBe("Bearer fresh");
  });

  test("other failures are not retried", async () => {
    for (const status of [400, 401, 404, 410]) {
      const { google, requests } = client([{ status }, { body: {} }]);
      await failure(google.get(url, json));
      expect(requests).toHaveLength(1);
    }
  });

  test("a post retries a rate limit but not a server error, which may have run it", async () => {
    const limited = client([{ status: 429 }, { body: {} }]);
    expect(await Effect.runPromise(limited.google.post(url, {}, json))).toEqual({});
    const failed = client([{ status: 500 }, { body: {} }]);
    expect(await failure(failed.google.post(url, {}, json))).toMatchObject({
      errorCode: "provider_http_500",
    });
    expect(failed.requests).toHaveLength(1);
  });

  test("Retry-After sets a longer wait, and a wait too long for one request is returned", async () => {
    const honoured = client([{ status: 429, headers: { "retry-after": "7" } }, { body: {} }]);
    await Effect.runPromise(honoured.google.get(url, json));
    expect(honoured.delays).toEqual([7000]);

    const shorter = client([{ status: 429, headers: { "retry-after": "0" } }, { body: {} }]);
    await Effect.runPromise(shorter.google.get(url, json));
    expect(shorter.delays).toEqual([375]);

    const long = client([{ status: 429, headers: { "retry-after": "3600" } }, { body: {} }]);
    const error = await failure(long.google.get(url, json));
    expect(error).toBeInstanceOf(GoogleRateLimited);
    expect(error).toMatchObject({ retryAfterMs: 3_600_000 });
    expect(long.delays).toEqual([]);
    expect(long.requests).toHaveLength(1);
  });

  test("Retry-After accepts seconds or an HTTP date", () => {
    const now = Date.parse("2026-11-22T12:00:00Z");
    expect(parseRetryAfterMs("120", now)).toBe(120_000);
    expect(parseRetryAfterMs("Sun, 22 Nov 2026 12:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfterMs("Sun, 22 Nov 2026 11:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfterMs("soon", now)).toBeNull();
    expect(parseRetryAfterMs(null, now)).toBeNull();
  });
});
