import { createGoogleClient } from "./client";
import { GoogleUnavailable } from "./errors";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { z } from "zod";

const url = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const json = z.json();

test.each(["GET", "POST"] as const)(
  "a stalled token refresh times out after 30 seconds without retrying %s",
  async (method) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        let requests = 0;
        let refreshes = 0;
        let completed = false;
        let finishRefresh!: (token: string) => void;
        const tokens: (string | null)[] = [];
        const google = createGoogleClient({
          token: "expired",
          product: "calendar",
          refreshToken: () => {
            refreshes++;
            return new Promise<string>((resolve) => {
              finishRefresh = resolve;
            });
          },
          fetch: async (_url, init) => {
            requests++;
            tokens.push(new Headers(init.headers).get("authorization"));
            return requests === 1
              ? Response.json(null, { status: 401 })
              : Response.json({ ok: true });
          },
        });
        const request = method === "GET" ? google.get(url, json) : google.post(url, {}, json);
        const fiber = yield* request.pipe(
          Effect.result,
          Effect.tap(() =>
            Effect.sync(() => {
              completed = true;
            }),
          ),
          Effect.forkChild,
        );
        yield* TestClock.adjust(29_999);
        expect(refreshes).toBe(1);
        expect(completed).toBe(false);
        yield* TestClock.adjust(1);
        expect(completed).toBe(true);
        const result = yield* Fiber.join(fiber);
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { errorCode: "provider_unreachable" },
        });
        if (result._tag === "Failure") expect(result.failure).toBeInstanceOf(GoogleUnavailable);
        expect(requests).toBe(1);
        finishRefresh("late-token");
        yield* TestClock.adjust(60_000);
        expect(requests).toBe(1);
        expect(yield* google.get(url, json)).toEqual({ ok: true });
        expect(tokens).toEqual(["Bearer expired", "Bearer expired"]);
        expect(refreshes).toBe(1);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  },
);

test("interrupting token refresh stays cancellation and ignores a late token", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let completed = false;
      let finishRefresh!: (token: string) => void;
      const tokens: (string | null)[] = [];
      const google = createGoogleClient({
        token: "expired",
        product: "calendar",
        refreshToken: () =>
          new Promise<string>((resolve) => {
            finishRefresh = resolve;
          }),
        fetch: async (_url, init) => {
          tokens.push(new Headers(init.headers).get("authorization"));
          return tokens.length === 1
            ? Response.json(null, { status: 401 })
            : Response.json({ ok: true });
        },
      });
      const fiber = yield* google.get(url, json).pipe(
        Effect.result,
        Effect.tap(() =>
          Effect.sync(() => {
            completed = true;
          }),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust(0);
      expect(finishRefresh).toBeFunction();
      yield* Fiber.interrupt(fiber);
      finishRefresh("late-token");
      yield* TestClock.adjust(60_000);
      expect(completed).toBe(false);
      expect(tokens).toEqual(["Bearer expired"]);
      expect(yield* google.get(url, json)).toEqual({ ok: true });
      expect(tokens).toEqual(["Bearer expired", "Bearer expired"]);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test.each(["headers", "body"] as const)(
  "a stalled response %s times out after 30 seconds and aborts the request without retrying",
  async (stage) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        let requests = 0;
        let completed = false;
        let signal: AbortSignal | undefined;
        const google = createGoogleClient({
          token: "secret-token",
          product: "calendar",
          fetch: async (_url, init) => {
            requests++;
            signal = init.signal ?? undefined;
            if (stage === "headers") return new Promise<Response>(() => {});
            return new Response(
              new ReadableStream({
                start(controller) {
                  signal?.addEventListener("abort", () => controller.error(new Error("Aborted.")), {
                    once: true,
                  });
                },
              }),
            );
          },
        });
        const fiber = yield* google.get(url, json).pipe(
          Effect.result,
          Effect.tap(() =>
            Effect.sync(() => {
              completed = true;
            }),
          ),
          Effect.forkChild,
        );
        yield* TestClock.adjust(29_999);
        expect(completed).toBe(false);
        expect(signal?.aborted).toBe(false);
        yield* TestClock.adjust(1);
        expect(yield* Fiber.join(fiber)).toMatchObject({
          _tag: "Failure",
          failure: { errorCode: "provider_unreachable" },
        });
        expect(signal?.aborted).toBe(true);
        expect(requests).toBe(1);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  },
);

test("interrupting an in-flight request aborts fetch without turning cancellation into a provider failure", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let requests = 0;
      let completed = false;
      let signal: AbortSignal | undefined;
      const google = createGoogleClient({
        token: "secret-token",
        product: "calendar",
        fetch: async (_url, init) => {
          requests++;
          signal = init.signal ?? undefined;
          return new Promise<Response>(() => {});
        },
      });
      const fiber = yield* google.get(url, json).pipe(
        Effect.result,
        Effect.tap(() =>
          Effect.sync(() => {
            completed = true;
          }),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust(0);
      expect(requests).toBe(1);
      expect(signal?.aborted).toBe(false);
      yield* Fiber.interrupt(fiber);
      yield* TestClock.adjust(60_000);
      expect(signal?.aborted).toBe(true);
      expect(completed).toBe(false);
      expect(requests).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("interrupting a backoff prevents the next HTTP attempt", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let requests = 0;
      const google = createGoogleClient({
        token: "secret-token",
        product: "calendar",
        fetch: async () => {
          requests++;
          return Response.json(null, { status: 429 });
        },
      });
      const fiber = yield* google.get(url, json).pipe(Effect.result, Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(requests).toBe(1);
      yield* Fiber.interrupt(fiber);
      yield* TestClock.adjust(60_000);
      expect(requests).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("Retry-After HTTP dates use the Effect clock and do not retry early", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let requests = 0;
      const google = createGoogleClient({
        token: "secret-token",
        product: "calendar",
        fetch: async () => {
          requests++;
          return requests === 1
            ? Response.json(null, {
                status: 429,
                headers: { "retry-after": "Thu, 01 Jan 1970 00:00:07 GMT" },
              })
            : Response.json({ ok: true });
        },
      });
      const fiber = yield* google.get(url, json).pipe(Effect.forkChild);
      yield* TestClock.adjust(6_999);
      expect(requests).toBe(1);
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toEqual({ ok: true });
      expect(requests).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
