import { throwIfAborted } from "./abort";
import { expect, test } from "bun:test";

test("an abort stops a transfer even where AbortSignal has no throwIfAborted", () => {
  // React Native's signal: `aborted` and `reason`, without the method.
  expect(() => throwIfAborted({ aborted: false, reason: undefined })).not.toThrow();
  expect(() => throwIfAborted(undefined)).not.toThrow();
  expect(() => throwIfAborted({ aborted: true, reason: undefined })).toThrow(
    "The operation was aborted.",
  );
  const reason = new Error("Workspace closed.");
  expect(() => throwIfAborted({ aborted: true, reason })).toThrow(reason);
});
