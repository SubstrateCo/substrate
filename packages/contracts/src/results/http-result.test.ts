import { readResult, ApiError, NetworkError } from "./http-result";
import type { ServiceResult } from "./result";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function envelope(body: ServiceResult<unknown>, init: { status?: number } = {}) {
  return { status: init.status ?? 200, json: async () => body };
}

function rejectsApiError(result: Promise<unknown>, fields: Partial<ApiError>) {
  return rejects(result, (error) => {
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject(fields);
    return true;
  });
}

test("API failures preserve admission cooldowns for callers", async () => {
  const result = readResult(
    Promise.resolve(
      envelope(
        {
          success: false,
          error: { code: "RATE_LIMITED", message: "Slow down.", retryAfterSeconds: 12 },
        },
        { status: 429 },
      ),
    ),
  );
  await rejectsApiError(result, {
    code: "RATE_LIMITED",
    status: 429,
    retryAfterSeconds: 12,
  });
});

test("returns success data, including nullable session data", async () => {
  expect(await readResult(Promise.resolve(envelope({ success: true, data: null })))).toBeNull();
  expect(
    await readResult(Promise.resolve(envelope({ success: true, data: { id: "task" } }))),
  ).toEqual({ id: "task" });
});

test("preserves compatibility recovery metadata on API failures", async () => {
  const compatibility = { supportedProtocols: [2] };
  const result = readResult(
    Promise.resolve(
      envelope(
        {
          success: false,
          error: {
            code: "CLIENT_INCOMPATIBLE",
            message: "Incompatible API.",
            compatibility,
          },
        },
        { status: 409 },
      ),
    ),
  );
  await rejectsApiError(result, {
    code: "CLIENT_INCOMPATIBLE",
    status: 409,
    compatibility,
  });
});

test("rejects error envelopes with their code, message, and HTTP status", async () => {
  const response = Promise.resolve(
    envelope(
      { success: false, error: { code: "FORBIDDEN", message: "Workspace access denied." } },
      { status: 403 },
    ),
  );
  await rejectsApiError(readResult(response), {
    code: "FORBIDDEN",
    message: "Workspace access denied.",
    status: 403,
  });
});

test("rejects an error envelope even when HTTP status is successful", async () => {
  const result = readResult(
    Promise.resolve(
      envelope({ success: false, error: { code: "CONFLICT", message: "Already exists." } }),
    ),
  );
  await rejectsApiError(result, { code: "CONFLICT" });
});

test("preserves public copy and structured reasons", async () => {
  const result = readResult(
    Promise.resolve(
      envelope(
        {
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Verify email.",
            userMessage: "Verify your email to continue.",
            reason: "EMAIL_NOT_VERIFIED",
          },
        },
        { status: 403 },
      ),
    ),
  );
  await rejectsApiError(result, {
    code: "FORBIDDEN",
    status: 403,
    userMessage: "Verify your email to continue.",
    reason: "EMAIL_NOT_VERIFIED",
  });
});

test("classifies rejected requests but not response parsing failures as connectivity failures", async () => {
  await rejects(readResult(Promise.reject(new TypeError("Failed to fetch"))), NetworkError);
  const parsingError = new TypeError("Broken response handler");
  await rejectsApiError(
    readResult(
      Promise.resolve({
        status: 200,
        json: async () => {
          throw parsingError;
        },
      }),
    ),
    { code: "INTERNAL_ERROR", status: 200 },
  );
  const cancellation = new DOMException("Aborted", "AbortError");
  await rejects(readResult(Promise.reject(cancellation)), (error) => error === cancellation);
});

test("non-JSON gateway failures retain their HTTP status", async () => {
  const result = readResult(
    Promise.resolve({
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token '<', \"<html>Bad \"... is not valid JSON");
      },
    }),
  );
  await rejectsApiError(result, { code: "INTERNAL_ERROR", status: 502 });
});

test("preserves cancellation while reading the response body", async () => {
  const cancellation = new DOMException("Aborted", "AbortError");
  const result = readResult(
    Promise.resolve({
      status: 200,
      json: async () => {
        throw cancellation;
      },
    }),
  );
  await rejects(result, (error) => error === cancellation);
});

test("malformed JSON envelopes become invalid-response API errors with their HTTP status", async () => {
  for (const body of [
    null,
    {},
    [],
    "success",
    { success: true },
    { success: "true", data: "not valid" },
    { success: false },
    { success: false, error: null },
    { success: false, error: {} },
    { success: false, error: { code: "UNKNOWN", message: "Unknown code" } },
    { success: false, error: { code: "FORBIDDEN", message: 42 } },
    { success: false, error: { code: "FORBIDDEN", message: "No", userMessage: {} } },
    { success: false, error: { code: "FORBIDDEN", message: "No", reason: 42 } },
    { success: false, error: { code: "FORBIDDEN", message: "No", compatibility: {} } },
    { success: false, error: { code: "RATE_LIMITED", message: "No", retryAfterSeconds: "12" } },
  ]) {
    // SAFETY: Deliberately simulate server JSON that violates the transport's declared type.
    await rejectsApiError(
      readResult(Promise.resolve(envelope(body as ServiceResult<unknown>, { status: 502 }))),
      {
        code: "INTERNAL_ERROR",
        message: "The server returned an invalid response.",
        status: 502,
      },
    );
  }
});

test("invalid JSON retains its decoding cause", async () => {
  const cause = new SyntaxError("Unexpected token '<'");
  await rejectsApiError(
    readResult(
      Promise.resolve({
        status: 502,
        json: async () => {
          throw cause;
        },
      }),
    ),
    { code: "INTERNAL_ERROR", status: 502, cause },
  );
});
