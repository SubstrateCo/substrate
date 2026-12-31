import {
  securityEvent,
  setSecurityIdentity,
  withSecurityContext,
  type SecurityEvent,
} from "./events";
import { expect, spyOn, test } from "bun:test";

test("security events only serialize bounded allowed fields", () => {
  const lines: string[] = [];
  withSecurityContext(
    { requestId: "server-id", method: "POST", clientIp: "203.0.113.1" },
    () => {
      const input = {
        event: "auth.operation" as const,
        outcome: "denied" as const,
        reason: `invalid\n\u0000${"x".repeat(400)}`,
        provider: "github",
        emailVerified: false,
        method: "DELETE",
        clientIp: "spoofed",
        body: "body-secret",
        email: "private@example.com",
        token: "token-secret",
      };
      securityEvent(input);
    },
    (line) => lines.push(line),
  );
  const record = JSON.parse(lines[0]!);
  expect(record).toMatchObject({
    schemaVersion: 1,
    service: "api",
    message: "auth.operation",
    level: "warn",
    requestId: "server-id",
    method: "POST",
    clientIp: "203.0.113.1",
    provider: "github",
    emailVerified: false,
  });
  expect(record.reason).toBe(`invalid${"x".repeat(249)}`);
  expect(lines[0]).not.toMatch(/body-secret|private@example.com|token-secret|\\n|\\u0000/);
  expect(record.eventId).toBeString();
  expect(record.timestamp).toBeString();
});

test("parallel request identities and child contexts do not leak", async () => {
  const records: (SecurityEvent & { requestId?: string })[] = [];
  const log = (line: string) => records.push(JSON.parse(line));
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await Promise.all([
    withSecurityContext(
      { requestId: "first" },
      async () => {
        setSecurityIdentity({
          userId: "user-first",
          organizationId: "org-first",
          sessionId: "session-first",
        });
        await ready;
        securityEvent({ event: "auth.operation", outcome: "success" });
        withSecurityContext({ requestId: "child" }, () => {
          securityEvent({ event: "auth.operation", outcome: "accepted" });
        });
      },
      log,
    ),
    withSecurityContext(
      { requestId: "second" },
      async () => {
        setSecurityIdentity({ userId: "user-second", organizationId: null });
        release();
        await ready;
        securityEvent({ event: "auth.operation", outcome: "success" });
      },
      log,
    ),
  ]);
  expect(records.find((record) => record.requestId === "first")).toMatchObject({
    userId: "user-first",
    organizationId: "org-first",
    sessionId: "session-first",
  });
  const second = records.find((record) => record.requestId === "second");
  expect(second).toMatchObject({
    userId: "user-second",
    organizationId: null,
  });
  expect(second).not.toHaveProperty("sessionId");
  expect(records.find((record) => record.requestId === "child")).not.toHaveProperty("userId");
});

test("identity updates outside a request have no effect", () => {
  setSecurityIdentity({ userId: "outside-user" });
  const lines: string[] = [];
  withSecurityContext(
    { requestId: "new" },
    () => {
      securityEvent({ event: "auth.operation", outcome: "success" });
    },
    (line) => lines.push(line),
  );
  expect(JSON.parse(lines[0]!)).not.toHaveProperty("userId");
});

test("sink failures cannot escape or reveal sink error details", () => {
  const fallback = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(() =>
      withSecurityContext(
        { requestId: "failed" },
        () => {
          securityEvent({ event: "auth.operation", outcome: "success" });
        },
        () => {
          throw new Error("sink-secret");
        },
      ),
    ).not.toThrow();
    expect(fallback).toHaveBeenCalledWith(
      '{"event":"security.logging_failed","message":"security.logging_failed","level":"error","service":"api","outcome":"error"}',
    );
    fallback.mockImplementation(() => {
      throw new Error("fallback-secret");
    });
    expect(() =>
      withSecurityContext(
        { requestId: "failed-again" },
        () => {
          securityEvent({ event: "auth.operation", outcome: "success" });
        },
        () => {
          throw new Error("sink-secret");
        },
      ),
    ).not.toThrow();
  } finally {
    fallback.mockRestore();
  }
});
