import {
  AccessDeniedError,
  AppDisabledError,
  BillingRequiredError,
  ConflictError,
  PermissionRequiredError,
  StorageQuotaExceededError,
  ValidationError,
} from "@substrate/database";

import { createServiceResult, ServiceError } from "./service-result";
import { describe, expect, test } from "bun:test";
import { z } from "zod";

function recorded() {
  const logs: string[][] = [];
  return { logs, serviceResult: createServiceResult((...line) => logs.push(line)) };
}
const { serviceResult } = recorded();

describe("service results", () => {
  test.each([
    [{ name: "private-operation-name" }, "Invalid query: expected a string."],
    [{ query: "" }, "Invalid query: use at least 1 character."],
    [{ query: "private".repeat(30) }, "Invalid query: use at most 200 characters."],
    [{ query: 42 }, "Invalid query: expected a string."],
    [{ query: "launch", "private-key": "private-value" }, "Invalid request input."],
  ])("returns safe search validation feedback for %j", async (input, message) => {
    const result = await serviceResult(async () =>
      z.strictObject({ query: z.string().min(1).max(200) }).parse(input),
    );
    expect(result).toEqual({
      success: false,
      error: { code: "INVALID_INPUT", message, userMessage: message },
    });
  });

  test("does not expose custom validation messages or dynamic field paths", async () => {
    const { logs, serviceResult } = recorded();
    for (const schema of [
      z.record(z.string(), z.string()),
      z.object({ query: z.string().refine(() => false, "private internal detail") }),
    ]) {
      const result = await serviceResult(async () =>
        schema.parse({ query: "private-value", "private-record-id": 42 }),
      );
      expect(result).toEqual({
        success: false,
        error: {
          code: "INVALID_INPUT",
          message: "Invalid request input.",
          userMessage: "Invalid request input.",
        },
      });
    }
    expect(logs).toEqual([]);
  });

  test("cancellation is not logged or converted into a service failure", async () => {
    const controller = new AbortController();
    const { logs, serviceResult } = recorded();
    const result = serviceResult(async () => {
      controller.abort();
      controller.signal.throwIfAborted();
      return null;
    }, controller.signal);
    expect(await result.catch((error) => error)).toBe(controller.signal.reason);
    expect(logs).toEqual([]);
  });

  test.each([
    [
      new ServiceError("UNAUTHENTICATED", "Sign in to continue."),
      "UNAUTHENTICATED",
      "Sign in to continue.",
    ],
    [new ServiceError("FORBIDDEN", "Verify your email."), "FORBIDDEN", "Verify your email."],
    [new AccessDeniedError(), "NOT_FOUND", "Item not found or access denied."],
    [new AppDisabledError(), "APP_DISABLED", "This app is disabled for this organization."],
    [
      new BillingRequiredError(),
      "BILLING_REQUIRED",
      "This workspace is locked until its owner subscribes.",
    ],
    [
      new PermissionRequiredError("Admin access is required."),
      "FORBIDDEN",
      "Admin access is required.",
    ],
    [new ValidationError("Invalid task status."), "INVALID_INPUT", "Invalid task status."],
    [new ConflictError("Task already exists."), "CONFLICT", "Task already exists."],
    [
      new StorageQuotaExceededError(30 * 1024 ** 3),
      "STORAGE_QUOTA_EXCEEDED",
      "This file does not fit in the workspace's 30 GB of file storage. Delete files to make room, or add members: each member adds 10 GB.",
    ],
  ] as const)("maps expected failure %s to %s", async (error, code, message) => {
    const result = await serviceResult(async () => {
      throw error;
    });
    expect(result).toEqual({ success: false, error: { code, message, userMessage: message } });
  });

  test("trusts database error classes, not an error that only shares their name", async () => {
    const foreign = Object.assign(new Error("relation users: private detail"), {
      name: "ValidationError",
    });
    const result = await serviceResult(async () => {
      throw foreign;
    });
    expect(result).toMatchObject({ success: false, error: { code: "INTERNAL_ERROR" } });
  });

  test("preserves structured recovery reasons", async () => {
    expect(
      await serviceResult(async () => {
        throw new ServiceError("FORBIDDEN", "Verify your email.", "EMAIL_NOT_VERIFIED");
      }),
    ).toEqual({
      success: false,
      error: {
        code: "FORBIDDEN",
        message: "Verify your email.",
        userMessage: "Verify your email.",
        reason: "EMAIL_NOT_VERIFIED",
      },
    });
  });

  test("does not expose unexpected errors or their messages in logs", async () => {
    const { logs, serviceResult } = recorded();
    const result = await serviceResult(async () => {
      throw new Error("postgres://private-credential");
    });
    expect(result).toEqual({
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "The operation is unavailable. Please try again.",
      },
    });
    expect(logs).toEqual([["Service operation failed", "Error"]]);
  });
});
