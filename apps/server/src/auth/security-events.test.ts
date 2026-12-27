import { withSecurityContext } from "../shared/security/events";
import {
  authAccountChanged,
  authLibraryLog,
  authIdentity,
  authMembershipChanged,
  authOperationFailure,
  authPasswordChanged,
  authRequestAccepted,
  authSessionChanged,
  authSignInCompleted,
  authUserCreated,
  authUserUpdated,
} from "./security-events";
import { APIError } from "better-auth/api";
import { expect, spyOn, test } from "bun:test";

function capture(work: () => void) {
  const lines: string[] = [];
  withSecurityContext({ requestId: "request-a" }, work, (line) => lines.push(line));
  return { lines, events: lines.map((line) => JSON.parse(line)) };
}

test("direct lifecycle calls still log without inventing a request identity", () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    authUserCreated({ id: "direct-user", emailVerified: false });
    expect(log.mock.calls).toHaveLength(1);
    const event = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(event).toMatchObject({
      event: "auth.user_created",
      targetUserId: "direct-user",
      outcome: "success",
    });
    expect(event).not.toHaveProperty("requestId");
  } finally {
    log.mockRestore();
  }
});

test("user creation and actual session creation are separate facts with no secret payloads", () => {
  const user = {
    id: "alice",
    emailVerified: false,
    email: "private@example.test",
    password: "private-password",
  };
  const session = {
    id: "session-a",
    userId: "alice",
    activeOrganizationId: "org-a",
    token: "private-token",
  };
  const { events, lines } = capture(() => {
    authUserCreated(user);
    authSessionChanged("auth.session_created", session);
    authPasswordChanged("auth.password_changed", user.id);
    authSessionChanged("auth.session_revoked", session);
  });
  expect(events.map(({ event }) => event)).toEqual([
    "auth.user_created",
    "auth.session_created",
    "auth.password_changed",
    "auth.session_revoked",
  ]);
  expect(events[0]).toMatchObject({ targetUserId: "alice", emailVerified: false });
  expect(events[0]).not.toHaveProperty("sessionId");
  expect(events[2]).toMatchObject({
    requestId: "request-a",
    userId: "alice",
    sessionId: "session-a",
    organizationId: "org-a",
  });
  for (const secret of [user.email, user.password, session.token])
    expect(lines.join("\n")).not.toContain(secret);
});

test("operation failures require trusted API errors and fixed paths and codes", () => {
  const { events, lines } = capture(() => {
    authOperationFailure(
      "/sign-in/email",
      new APIError("UNAUTHORIZED", {
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "private-password",
      }),
    );
    authOperationFailure(
      "/change-password",
      new APIError("INTERNAL_SERVER_ERROR", {
        code: "private-code",
        message: "private-sql",
      }),
    );
    authOperationFailure("/attacker-path", new APIError("FORBIDDEN"));
    authOperationFailure("/get-session", new APIError("UNAUTHORIZED"));
    authOperationFailure("/sign-up/email", { status: true, token: "private-token" });
    authOperationFailure("/sign-in/email", new Response("private-body", { status: 401 }));
    authOperationFailure("/sign-in/email", { body: { code: "INVALID_EMAIL_OR_PASSWORD" } });
  });
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({
    event: "auth.operation",
    outcome: "failure",
    operation: "sign_in",
    reason: "invalid_credentials",
    status: 401,
  });
  expect(events[1]).toMatchObject({
    outcome: "error",
    operation: "change_password",
    reason: "auth_rejected",
    status: 500,
  });
  const output = lines.join("\n");
  expect(output).not.toContain("private");
  expect(output).not.toContain("attacker");
});

test("library logging retains only warning and error levels, never raw arguments", () => {
  const log: (level: string, ...args: unknown[]) => void = authLibraryLog;
  const { events, lines } = capture(() => {
    log("debug", "private-debug");
    log("info", "private-info");
    log("warn", "private-email", { token: "private-token" });
    log("error", new Error("private-sql"), { password: "private-password" });
  });
  expect(events.map(({ operation, outcome, reason }) => ({ operation, outcome, reason }))).toEqual([
    { operation: "internal", outcome: "failure", reason: "library_warning" },
    { operation: "internal", outcome: "error", reason: "library_error" },
  ]);
  expect(lines.join("\n")).not.toContain("private");
});

test("known library rejection categories retain no raw origin, callback, or state", () => {
  const { events, lines } = capture(() => {
    authLibraryLog("error", "Invalid origin: https://private-origin.example");
    authLibraryLog("error", "Invalid callbackURL: https://private-callback.example");
    authLibraryLog("error", "Failed to parse state private-state");
    authLibraryLog("error", "State not found private-state");
  });
  expect(events.map(({ reason }) => reason)).toEqual([
    "invalid_origin",
    "invalid_callback",
    "invalid_oauth_state",
    "invalid_oauth_state",
  ]);
  expect(lines.join("\n")).not.toContain("private-");
});

test("sign-in success requires the completed result, not the MFA challenge or signup response", () => {
  const { events } = capture(() => {
    authSignInCompleted("/sign-in/email", { twoFactorRedirect: true });
    authSignInCompleted("/sign-up/email", { token: "token", user: { id: "alice" } });
    authSignInCompleted("/sign-in/email", new APIError("UNAUTHORIZED"));
    authIdentity({
      user: { id: "alice", email: "private-email" },
      session: { id: "session-a", token: "private-token", activeOrganizationId: "org-a" },
    });
    authSignInCompleted("/sign-in/email", { token: "token", user: { id: "alice" } });
  });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    event: "auth.operation",
    operation: "sign_in",
    outcome: "success",
    userId: "alice",
    sessionId: "session-a",
    organizationId: "org-a",
  });
  expect(JSON.stringify(events)).not.toContain("private-");
});

test("membership changes distinguish the affected member from the authenticated actor", () => {
  const { events, lines } = capture(() => {
    authIdentity({
      user: { id: "operator" },
      session: { id: "operator-session", activeOrganizationId: "other-org" },
    });
    const membership = {
      organization: { id: "target-org" },
      member: { userId: "member", role: "admin" },
      previousRole: "member",
      email: "private-email",
      token: "private-token",
    };
    authMembershipChanged("member_role_updated", membership);
  });
  expect(events[0]).toMatchObject({
    event: "auth.membership_changed",
    operation: "member_role_updated",
    userId: "operator",
    targetUserId: "member",
    organizationId: "target-org",
    previousRole: "member",
    role: "admin",
  });
  expect(lines.join("\n")).not.toContain("private-");
});

test("signup and reset requests are accepted, not proof of login or completed mutations", () => {
  const { events, lines } = capture(() => {
    authRequestAccepted("/sign-up/email", {
      token: null,
      user: { id: "private-synthetic-id", email: "private-email" },
    });
    authRequestAccepted("/request-password-reset", { status: true, message: "private-message" });
    authRequestAccepted("/sign-up/email", new APIError("BAD_REQUEST"));
    authRequestAccepted("/request-password-reset", new Response("private-body"));
    authRequestAccepted("/get-session", { status: true });
    authRequestAccepted("/sign-in/email", { token: "private-token", user: { id: "alice" } });
  });
  expect(events.map(({ event, operation, outcome }) => ({ event, operation, outcome }))).toEqual([
    { event: "auth.operation", operation: "sign_up", outcome: "accepted" },
    { event: "auth.operation", operation: "request_password_reset", outcome: "accepted" },
  ]);
  expect(events.every((event) => !Object.hasOwn(event, "targetUserId"))).toBe(true);
  expect(lines.join("\n")).not.toContain("private");
});

test("account links allowlist provider names and password resets carry only owner identity", () => {
  const { events, lines } = capture(() => {
    authAccountChanged("auth.account_linked", { userId: "alice", providerId: "google" });
    authAccountChanged("auth.account_unlinked", {
      userId: "alice",
      providerId: "private-provider",
    });
    authPasswordChanged("auth.password_reset", "alice");
  });
  expect(events[0]).toMatchObject({
    event: "auth.account_linked",
    targetUserId: "alice",
    provider: "google",
  });
  expect(events[1]).toMatchObject({ event: "auth.account_unlinked", provider: "other" });
  expect(events[2]).toMatchObject({
    event: "auth.password_reset",
    outcome: "success",
    targetUserId: "alice",
  });
  expect(lines.join("\n")).not.toContain("private");
});

test("only selected security update paths report stored state, not generic profile updates", () => {
  const { events } = capture(() => {
    authUserUpdated({ id: "alice", emailVerified: true }, "/update-user");
    authUserUpdated({ id: "alice", emailVerified: true });
    authUserUpdated({ id: "alice", emailVerified: false }, "/verify-email");
    authUserUpdated({ id: "alice", emailVerified: true }, "/verify-email");
    authUserUpdated({ id: "alice", twoFactorEnabled: true }, "/two-factor/verify-totp");
    authUserUpdated({ id: "alice", twoFactorEnabled: false }, "/two-factor/disable");
    authUserUpdated({ id: "alice" }, "/two-factor/enable");
    authUserUpdated({ id: "alice", twoFactorEnabled: false }, "/two-factor/enable");
    authUserUpdated({ id: "alice", twoFactorEnabled: false }, "/two-factor/verify-totp");
    authUserUpdated({ id: "alice" }, "/admin/set-role");
  });
  expect(events.map(({ operation }) => operation)).toEqual([
    "email_verified",
    "mfa_enabled",
    "mfa_disabled",
    "role_updated",
  ]);
  expect(
    events.every(
      ({ event, targetUserId }) => event === "auth.user_updated" && targetUserId === "alice",
    ),
  ).toBe(true);
});

test("MFA verification success needs a verified result, not HTTP success alone", () => {
  const { events, lines } = capture(() => {
    const result = { token: "private-token", user: { id: "alice", email: "private-email" } };
    authSignInCompleted("/two-factor/verify-totp", result);
    authSignInCompleted("/two-factor/verify-backup-code", result);
    authSignInCompleted("/two-factor/verify-otp", result);
    authSignInCompleted("/two-factor/verify-totp", { status: true });
    authSignInCompleted("/two-factor/verify-totp", new APIError("UNAUTHORIZED"));
    authSignInCompleted("/sign-up/email", result);
    authSignInCompleted("/sign-in/social", result);
    authSignInCompleted("/attacker-path", result);
  });
  expect(events.map(({ operation }) => operation)).toEqual([
    "mfa_verify",
    "mfa_verify_backup_code",
    "mfa_verify_otp",
  ]);
  expect(
    events.every(({ outcome, targetUserId }) => outcome === "success" && targetUserId === "alice"),
  ).toBe(true);
  expect(lines.join("\n")).not.toContain("private");
});
