import { createOperatorMfaRecorder } from "./operator-mfa";
import { expect, mock, test } from "bun:test";

test("successful enrollment stamps the issued session, not the deleted token in its response", async () => {
  const verify = mock(async (_token: string) => {});
  await createOperatorMfaRecorder(verify)({
    returned: { token: "deleted-enrollment-session" },
    newSession: { session: { token: "issued-session" } },
  });
  expect(verify.mock.calls).toEqual([["issued-session"]]);
});

test("successful re-verification stamps the existing session when none was issued", async () => {
  const verify = mock(async (_token: string) => {});
  await createOperatorMfaRecorder(verify)({
    returned: { token: "existing-session" },
    newSession: null,
  });
  expect(verify.mock.calls).toEqual([["existing-session"]]);
});

test("failed verification cannot stamp a session even if context contains one", async () => {
  const verify = mock(async (_token: string) => {});
  await createOperatorMfaRecorder(verify)({
    returned: { code: "INVALID_CODE", message: "Invalid code" },
    newSession: { session: { token: "must-not-be-stamped" } },
  });
  expect(verify.mock.calls).toEqual([]);
});
