import { HarnessError } from "../../errors.ts";
import { NativeLifecycleError } from "../../native.ts";
import { acpAuthRequired } from "../api.ts";
import { isMissingSession, native, openRequestError } from "./request-errors.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("resume fallback requires a not-found error for the requested session", () => {
  const missing = { code: -32002, data: { sessionId: "native-1" } };
  expect(
    isMissingSession(new HarnessError("native-request", "Missing", { cause: missing }), "native-1"),
  ).toBe(true);
  expect(isMissingSession(missing, "another-session")).toBe(false);
  expect(isMissingSession({ code: -32002, data: { uri: "file:///missing" } }, "native-1")).toBe(
    false,
  );
  expect(isMissingSession({ code: -32000, data: { sessionId: "native-1" } }, "native-1")).toBe(
    false,
  );
});

test("request errors preserve their cause and use the expected harness code", async () => {
  const existing = new HarnessError("invalid-response", "Bad answer");
  for (const [cause, code, message] of [
    [{ code: -32000 }, acpAuthRequired, "Sign in to the agent first."],
    [new Error("Request failed"), "native-request", "Request failed"],
    ["unknown failure", "native-request", "ACP request failed."],
  ] as const) {
    await rejects(
      native(() => Promise.reject(cause)),
      (error: Error) => {
        expect(error).toBeInstanceOf(HarnessError);
        expect(error).toMatchObject({ code, message, cause });
        return true;
      },
    );
  }
  await rejects(
    native(() => Promise.reject(existing)),
    (error: Error) => error === existing,
  );
});

test("a closed connection takes precedence over the original error", async () => {
  const cause = new HarnessError(acpAuthRequired, "Sign in");
  await rejects(
    native(() => Promise.reject(cause), AbortSignal.abort()),
    (error: Error) => {
      expect(error).toMatchObject({
        code: "disconnected",
        message: "The ACP connection closed.",
        cause,
      });
      return true;
    },
  );
});

test("open lock classification preserves generic, disconnected and non-native errors", () => {
  for (const error of [
    new NativeLifecycleError({ cause: new Error("database is locked") }),
    new NativeLifecycleError({
      cause: new HarnessError("native-request", "Failed to execute statement"),
    }),
    new HarnessError("disconnected", "database is locked"),
    new HarnessError("native-auth-required", "SQLITE_BUSY"),
  ])
    expect(openRequestError(error)).toBe(error);
});
