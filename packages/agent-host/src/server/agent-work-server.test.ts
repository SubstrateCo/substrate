import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

import {
  AgentWorkDefinitiveError,
  AgentWorkOutageError,
  AgentWorkReleasedError,
} from "../runtime/failures.ts";
import { runtimeFixture } from "../runtime/test-support.ts";
import { createServerCall, createServerRequest } from "./agent-work-server.ts";
import { expect, spyOn, test } from "bun:test";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import { rejects } from "node:assert/strict";
import { z } from "zod";

test("host admission errors retain cooldowns without replaying a mutation or invalidating auth", async () => {
  let requests = 0;
  let denied = false;
  const call = createServerCall({
    backend: "https://api.test",
    onDenied: () => {
      denied = true;
    },
    fetchAPI: async () => {
      requests++;
      return Response.json(
        {
          success: false,
          error: {
            code: "RATE_LIMITED",
            message: "Try again later.",
            retryAfterSeconds: 30,
          },
        },
        { status: 429 },
      );
    },
  });
  await rejects(call("/agent-work/host/finish", {}, z.unknown()), {
    code: "RATE_LIMITED",
    retryAfterSeconds: 30,
  });
  expect(requests).toBe(1);
  expect(denied).toBe(false);
});

test("host calls stamp protocol metadata and preserve mismatch without auth invalidation", async () => {
  let blocked: CompatibilityPolicy | null = null;
  let requests = 0;
  let denied = false;
  const call = createServerCall({
    backend: "https://api.test",
    blocked: () => blocked,
    onIncompatible: (policy) => {
      blocked = policy;
    },
    onDenied: () => {
      denied = true;
    },
    fetchAPI: async (_url, init) => {
      requests++;
      expect(new Headers(init.headers).get(apiProtocolHeader)).toBe(String(apiProtocol));
      return Response.json(compatibilityFailure({ supportedProtocols: [apiProtocol + 1] }), {
        status: 409,
      });
    },
  });
  await rejects(call("/agent-work/host/reconcile", {}, z.unknown()), {
    code: "CLIENT_INCOMPATIBLE",
  });
  await rejects(call("/agent-work/host/finish", {}, z.unknown()), { code: "CLIENT_INCOMPATIBLE" });
  expect(requests).toBe(1);
  expect(denied).toBe(false);
});

test.each([
  { success: true, data: { ready: "yes" } },
  { success: false, error: { message: "Missing code" } },
  null,
])("invalid API responses keep the host error code", async (response) => {
  const call = createServerCall({
    backend: "https://example.test",
    fetchAPI: async () => Response.json(response),
  });
  await rejects(call("/agent-work/host/reconcile", {}, z.object({ ready: z.boolean() })), {
    constructor: AgentWorkDefinitiveError,
    code: "INVALID_RESPONSE",
    message: "/agent-work/host/reconcile",
  });
});

test.each(["UNAUTHENTICATED", "FORBIDDEN", "WORKSPACE_CHANGED", "NOT_FOUND"])(
  "server errors preserve %s and notify only on access denial",
  async (code) => {
    let denied = false;
    const call = createServerCall({
      backend: "https://example.test",
      fetchAPI: async () =>
        Response.json({ success: false, error: { code, message: "Request rejected" } }),
      onDenied: () => {
        denied = true;
      },
    });
    await rejects(call("/agent-work/host/reconcile", {}, z.object({ ready: z.boolean() })), {
      constructor:
        code === "UNAUTHENTICATED" || code === "WORKSPACE_CHANGED"
          ? AgentWorkDefinitiveError
          : AgentWorkReleasedError,
      code,
      message: "Request rejected",
    });
    expect(denied).toBe(code !== "NOT_FOUND");
  },
);

test.each(["headers", "body"] as const)(
  "a stalled response %s times out as a retryable network failure",
  async (phase) => {
    let signal: AbortSignal | null | undefined;
    const request = createServerRequest({
      backend: "https://example.test",
      fetchAPI: async (_url, init) => {
        if (signal) {
          init.signal?.throwIfAborted();
          return Response.json({ success: true, data: { ready: true } });
        }
        signal = init.signal;
        // Even a transport that ignores abort must release the host cycle.
        const stalled = new Promise<never>(() => {});
        if (phase === "headers") return stalled;
        const response = new Response();
        spyOn(response, "json").mockReturnValue(stalled);
        return response;
      },
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        const call = request("/agent-work/host/sync", {}, z.object({ ready: z.boolean() }));
        const pending = yield* Effect.result(call).pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* TestClock.adjust(29_999);
        expect(signal?.aborted).toBe(false);
        yield* TestClock.adjust(1);
        const outcome = yield* Fiber.join(pending);
        if (Result.isSuccess(outcome)) throw new Error("Expected a timeout");
        expect(outcome.failure).toBeInstanceOf(AgentWorkOutageError);
        expect(outcome.failure).toMatchObject({ code: "TIMEOUT" });
        expect(signal?.aborted).toBe(true);
        expect(yield* call).toEqual({ ready: true });
      }).pipe(Effect.provide(TestClock.layer())),
    );
  },
);

test("a stalled reconciliation releases the host cycle so a queued follow-up can start", async () => {
  const f = await runtimeFixture();
  const pending = Promise.withResolvers<Response>();
  try {
    await f.runtime.start();
    const first = await f.message({ body: "Hi" });
    await f.completeWithReply(first.turnId);
    const reconcile = f.control.api.reconcile.bind(f.control.api);
    let stalled = true;
    const call = createServerCall({
      backend: "https://example.test",
      fetchAPI: async () => {
        if (stalled) return pending.promise;
        return Response.json({ success: true, data: null });
      },
    });
    f.control.api.reconcile = async (...args) => {
      await call("/agent-work/host/reconcile", {}, z.null());
      return reconcile(...args);
    };
    await f.tick();
    const followup = f.ownerItem({
      conversationId: first.conversationId,
      body: "Please continue.",
    });
    const queued = f.control.queueTurn({ session: followup.session, items: [followup.item] });
    await f.tick();
    expect(f.turns().map((entry) => entry.context.turnId)).not.toContain(queued.turn.id);
    stalled = false;
    pending.reject(new TypeError("Network unavailable"));
    await f.settle();
    await f.tick();
    expect(f.turns().map((entry) => entry.context.turnId)).toContain(queued.turn.id);
  } finally {
    pending.resolve(Response.json({ success: true, data: null }));
    await f.close();
  }
});
