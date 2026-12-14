import { elicitationRequest } from "./elicitation-request.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

test("session elicitations retain their session scope", () => {
  const request = { sessionId: "session-a" };
  const opened = elicitationRequest(request, z.string());
  expect(opened.sessionId).toBe("session-a");
  expect(opened.data).toBe(request);
});

test("request-scoped elicitations do not acquire a session", () => {
  const request = { requestId: "request-a" };
  const opened = elicitationRequest(request, z.string());
  expect(opened.sessionId).toBeUndefined();
  expect(opened.data).toBe(request);
});
