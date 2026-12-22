import { ApiError, NetworkError } from "@substrate/contracts/http-result";

import { meetingDiagnosticFailure } from "./diagnostics";
import { expect, test } from "bun:test";

test("meeting diagnostic failures retain only the failure class and HTTP status", () => {
  expect(
    meetingDiagnosticFailure(
      new ApiError("INTERNAL_ERROR", "Private server error https://example.com/?token=secret", 503),
    ),
  ).toEqual({ failure: "api", status: 503 });
  expect(meetingDiagnosticFailure(new NetworkError("Private network details"))).toEqual({
    failure: "network",
  });
  expect(meetingDiagnosticFailure(new Error("Private unexpected error"))).toEqual({
    failure: "unknown",
  });
});
