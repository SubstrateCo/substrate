import {
  AgentWorkDefinitiveError,
  AgentWorkOutageError,
  AgentWorkReleasedError,
  agentWorkFailure,
  classifyFailure,
  retryDelayMs,
  startupFailureMessage,
} from "./failures.ts";
import { RuntimeWorkError } from "./work.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";

test("server codes map to outage, released and definitive failures", () => {
  const outage = agentWorkFailure("RATE_LIMITED", "Try again later.", 30);
  expect(outage).toBeInstanceOf(AgentWorkOutageError);
  expect(outage.code).toBe("RATE_LIMITED");
  expect(outage.message).toBe("Try again later.");
  expect(outage.retryAfterSeconds).toBe(30);

  for (const code of ["CLIENT_INCOMPATIBLE", "SERVICE_UNAVAILABLE", "disconnected"])
    expect(agentWorkFailure(code)).toBeInstanceOf(AgentWorkOutageError);

  for (const code of ["CONFLICT", "NOT_FOUND", "FORBIDDEN"])
    expect(agentWorkFailure(code)).toBeInstanceOf(AgentWorkReleasedError);

  for (const code of [
    "UNAUTHENTICATED",
    "WORKSPACE_CHANGED",
    "INVALID_RESPONSE",
    "resume-failed",
  ]) {
    const failure = agentWorkFailure(code);
    expect(failure).toBeInstanceOf(AgentWorkDefinitiveError);
    expect(failure.code).toBe(code);
    expect(failure.message).toBe(code);
  }
});

test("classification keeps outage codes retryable without the unknown-failure budget", () => {
  expect(
    classifyFailure(new AgentWorkOutageError({ code: "TIMEOUT", message: "Timed out." })),
  ).toEqual({ kind: "outage", code: "TIMEOUT", retryAfterSeconds: 0 });
  expect(classifyFailure(new TypeError("fetch failed"))).toEqual({
    kind: "outage",
    code: undefined,
    retryAfterSeconds: 0,
  });
  // Harness errors arrive as plain coded errors, not tagged failures.
  expect(classifyFailure({ code: "harness-unavailable" })).toEqual({
    kind: "outage",
    code: "harness-unavailable",
    retryAfterSeconds: 0,
  });
  expect(classifyFailure({ code: "RATE_LIMITED", retryAfterSeconds: 12 })).toEqual({
    kind: "outage",
    code: "RATE_LIMITED",
    retryAfterSeconds: 12,
  });
});

test("classification separates released, definitive and unknown failures", () => {
  expect(classifyFailure(agentWorkFailure("FORBIDDEN"))).toEqual({
    kind: "released",
    code: "FORBIDDEN",
  });
  expect(classifyFailure({ code: "resume-failed" })).toEqual({
    kind: "definitive",
    code: "resume-failed",
  });
  expect(classifyFailure(new Error("boom"))).toEqual({
    kind: "transient",
    code: undefined,
    retryAfterSeconds: 0,
  });
  expect(classifyFailure("boom")).toEqual({
    kind: "transient",
    code: undefined,
    retryAfterSeconds: 0,
  });
});

test("classification unwraps runtime work errors to the coded cause", () => {
  const wrapped = new RuntimeWorkError({ cause: { code: "no-live-turn" } });
  expect(classifyFailure(wrapped)).toEqual({ kind: "definitive", code: "no-live-turn" });
});

test("startup summaries never include unrecognized error codes", () => {
  expect(startupFailureMessage("private provider payload")).toBe(startupFailureMessage(undefined));
  expect(startupFailureMessage(undefined)).toContain("Error code: unknown.");
  expect(startupFailureMessage("private provider payload")).not.toContain(
    "private provider payload",
  );
});

test("retry delay backs off exponentially, caps, and honours retry-after", () => {
  expect(
    [1, 2, 3, 4, 5, 6, 7, 8].map((attempts) => Effect.runSync(retryDelayMs(attempts, 0))),
  ).toEqual([5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000]);
  expect(Effect.runSync(retryDelayMs(1, 30))).toBe(30_000);
  expect(Effect.runSync(retryDelayMs(2, 5))).toBe(10_000);
});
