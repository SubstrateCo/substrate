import { HarnessError } from "../../errors.ts";
import { acpAuthRequired } from "../api.ts";
import { stopResultV2 } from "./events.ts";
import { expect, test } from "bun:test";

test("an auth error in the final idle state requires native sign-in", () => {
  const cause = { code: -32000, message: "Authentication required" };
  const result = stopResultV2({ stopReason: "error", error: cause });
  expect(result).toBeInstanceOf(HarnessError);
  expect(result).toMatchObject({
    code: acpAuthRequired,
    message: "Sign in to the agent first.",
    cause,
  });
});

test("other final-state errors keep their message and use the native request code", () => {
  const cause = { code: -32603, message: "Provider unavailable" };
  expect(stopResultV2({ stopReason: "error", error: cause })).toMatchObject({
    code: "native-request",
    message: "Provider unavailable",
  });
});

test("a final-state error without details uses the fallback message", () => {
  for (const error of [undefined, null]) {
    expect(stopResultV2({ stopReason: "error", error })).toMatchObject({
      code: "native-request",
      message: "The agent turn failed.",
    });
  }
});
