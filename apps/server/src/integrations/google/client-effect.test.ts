import { createGoogleClientEffect } from "./client";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { z } from "zod";

const url = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const json = z.json();

test.each(["headers", "body"] as const)(
  "a stalled response %s times out after 30 seconds and aborts the request without retrying",
  async (stage) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        let requests = 0;
        let completed = false;
        let signal: AbortSignal | undefined;
        const google = createGoogleClientEffect({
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
      const google = createGoogleClientEffect({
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
      const google = createGoogleClientEffect({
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
      const google = createGoogleClientEffect({
        token: "secret-token",
        product: "calendar",
        random: () => 0.5,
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
