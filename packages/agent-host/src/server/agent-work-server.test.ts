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
import { createServerCall } from "./agent-work-server.ts";
import { expect, spyOn, test } from "bun:test";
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
    const controller = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    let signal: AbortSignal | null | undefined;
    const waiting = Promise.withResolvers<void>();
    const call = createServerCall({
      backend: "https://example.test",
      fetchAPI: async (_url, init) => {
        signal = init.signal;
        const stalled = new Promise<never>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal?.reason), { once: true });
        });
        waiting.resolve();
        if (phase === "headers") return stalled;
        const response = new Response();
        spyOn(response, "json").mockReturnValue(stalled);
        return response;
      },
    });
    try {
      const pending = call("/agent-work/host/sync", {}, z.unknown());
      const rejected = rejects(pending, AgentWorkOutageError);
      await waiting.promise;
      controller.abort(new DOMException("Timed out", "TimeoutError"));
      // Reject immediately if no deadline was supplied, rather than hanging the test.
      expect(signal).toBe(controller.signal);
      await rejected;
    } finally {
      timeout.mockRestore();
    }
  },
);

test("a request after a timeout can succeed with a fresh deadline", async () => {
  const controller = new AbortController();
  controller.abort(new DOMException("Timed out", "TimeoutError"));
  const timeout = spyOn(AbortSignal, "timeout")
    .mockReturnValueOnce(controller.signal)
    .mockReturnValue(new AbortController().signal);
  const call = createServerCall({
    backend: "https://example.test",
    fetchAPI: async (_url, init) => {
      init.signal?.throwIfAborted();
      return Response.json({ success: true, data: { ready: true } });
    },
  });
  try {
    await rejects(call("/agent-work/host/reconcile", {}, z.unknown()), AgentWorkOutageError);
    expect(await call("/agent-work/host/reconcile", {}, z.object({ ready: z.boolean() }))).toEqual({
      ready: true,
    });
  } finally {
    timeout.mockRestore();
  }
});

test("a stalled reconciliation releases the host cycle so a queued follow-up can start", async () => {
  const f = await runtimeFixture();
  const controller = new AbortController();
  const timeout = spyOn(AbortSignal, "timeout")
    .mockReturnValueOnce(controller.signal)
    .mockReturnValue(new AbortController().signal);
  try {
    await f.runtime.start();
    const first = await f.message({ body: "Hi" });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const reconcile = f.control.api.reconcile.bind(f.control.api);
    let stalled = true;
    const call = createServerCall({
      backend: "https://example.test",
      fetchAPI: async (_url, init) => {
        if (stalled)
          return new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            });
          });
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
    controller.abort(new DOMException("Timed out", "TimeoutError"));
    await f.settle();
    await f.tick();
    expect(f.turns().map((entry) => entry.context.turnId)).toContain(queued.turn.id);
  } finally {
    timeout.mockRestore();
    await f.close();
  }
});
