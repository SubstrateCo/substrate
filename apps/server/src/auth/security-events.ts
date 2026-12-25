import { securityEvent, setSecurityIdentity } from "../shared/security/events";
import { APIError } from "better-auth/api";
import { z } from "zod";

const verifiedMfa = z.object({ token: z.string(), user: z.object({ id: z.string() }) });
const acceptedSignUp = z.object({
  token: z.string().nullable(),
  user: z.object({ id: z.string() }),
});
const acceptedResetRequest = z.object({ status: z.literal(true) });
const resolvedSession = z.object({
  user: z.object({ id: z.string() }),
  session: z.object({ id: z.string(), activeOrganizationId: z.string().nullable().optional() }),
});

// oxlint-disable-next-line deslop/no-unknown-parameters -- Better Auth supplies unknown session payloads at this hook boundary.
export function authIdentity(session: unknown) {
  const resolved = resolvedSession.safeParse(session);
  if (!resolved.success) return;
  setSecurityIdentity({
    userId: resolved.data.user.id,
    sessionId: resolved.data.session.id,
    organizationId: resolved.data.session.activeOrganizationId ?? null,
  });
}

const operations = {
  "/sign-in/email": "sign_in",
  "/sign-in/social": "social_sign_in",
  "/sign-up/email": "sign_up",
  "/sign-out": "sign_out",
  "/change-password": "change_password",
  "/reset-password": "reset_password",
  "/request-password-reset": "request_password_reset",
  "/change-email": "change_email",
  "/verify-email": "verify_email",
  "/link-social": "link_account",
  "/unlink-account": "unlink_account",
  "/revoke-session": "revoke_session",
  "/revoke-sessions": "revoke_sessions",
  "/revoke-other-sessions": "revoke_other_sessions",
  "/two-factor/enable": "mfa_enable",
  "/two-factor/disable": "mfa_disable",
  "/two-factor/verify-totp": "mfa_verify",
  "/two-factor/verify-backup-code": "mfa_verify_backup_code",
  "/two-factor/verify-otp": "mfa_verify_otp",
  "/admin/set-role": "set_role",
  "/admin/ban-user": "ban_user",
  "/admin/unban-user": "unban_user",
} as const;

function operation(path: string) {
  // SAFETY: hasOwn checks that the incoming Better Auth path is an own key of the fixed map.
  return Object.hasOwn(operations, path) ? operations[path as keyof typeof operations] : undefined;
}

// oxlint-disable-next-line deslop/no-unknown-parameters, deslop/prefer-literal-union -- Better Auth supplies arbitrary paths and unknown hook results.
export function authRequestAccepted(path: string, returned: unknown) {
  if (returned instanceof APIError || returned instanceof Response) return;
  const accepted =
    path === "/sign-up/email"
      ? acceptedSignUp.safeParse(returned).success
      : path === "/request-password-reset" && acceptedResetRequest.safeParse(returned).success;
  if (!accepted) return;
  securityEvent({
    event: "auth.operation",
    outcome: "accepted",
    operation: operation(path),
    reason: "request_accepted",
  });
}

// oxlint-disable-next-line deslop/no-unknown-parameters -- Better Auth supplies unknown hook results at this boundary.
export function authOperationFailure(path: string, returned: unknown) {
  const name = operation(path);
  if (!name || !(returned instanceof APIError)) return;
  const code = returned.body?.code ?? "";
  let reason: string;
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      reason = "invalid_credentials";
      break;
    case "EMAIL_NOT_VERIFIED":
      reason = "email_not_verified";
      break;
    case "EMAIL_DOMAIN_NOT_ALLOWED":
      reason = "email_domain_not_allowed";
      break;
    case "INVALID_PASSWORD":
      reason = "invalid_password";
      break;
    case "INVALID_TOKEN":
      reason = "invalid_token";
      break;
    case "INVALID_TWO_FACTOR_COOKIE":
    case "INVALID_CODE":
    case "INVALID_BACKUP_CODE":
      reason = "invalid_mfa";
      break;
    default:
      reason = "auth_rejected";
  }
  securityEvent({
    event: "auth.operation",
    outcome: returned.statusCode >= 500 ? "error" : "failure",
    operation: name,
    reason,
    status: returned.statusCode,
  });
}

// Classify fixed library prefixes without retaining attacker input or exception arguments.
// oxlint-disable-next-line deslop/no-unknown-parameters, deslop/prefer-literal-union -- Better Auth logger callback supplies arbitrary levels and unknown messages.
export function authLibraryLog(level: string, message?: unknown) {
  if (level !== "warn" && level !== "error") return;
  let reason = level === "error" ? "library_error" : "library_warning";
  const parsedMessage = z.string().safeParse(message);
  if (parsedMessage.success) {
    if (parsedMessage.data.startsWith("Invalid origin:")) reason = "invalid_origin";
    else if (parsedMessage.data.startsWith("Invalid callbackURL:")) reason = "invalid_callback";
    else if (
      parsedMessage.data.startsWith("Failed to parse state") ||
      parsedMessage.data.startsWith("State not found")
    )
      reason = "invalid_oauth_state";
  }
  securityEvent({
    event: "auth.operation",
    operation: "internal",
    outcome: level === "error" ? "error" : "failure",
    reason,
  });
}

// oxlint-disable-next-line deslop/no-unknown-parameters, deslop/prefer-literal-union -- Better Auth supplies arbitrary paths and unknown hook results.
export function authMfaVerified(path: string, returned: unknown) {
  if (
    path !== "/two-factor/verify-totp" &&
    path !== "/two-factor/verify-backup-code" &&
    path !== "/two-factor/verify-otp"
  )
    return;
  const verified = verifiedMfa.safeParse(returned);
  if (!verified.success) return;
  securityEvent({
    event: "auth.operation",
    outcome: "success",
    operation: operation(path),
    targetUserId: verified.data.user.id,
  });
}

// oxlint-disable-next-line deslop/no-unknown-parameters -- Better Auth supplies unknown hook results at this boundary.
export function authSignInCompleted(path: string, returned: unknown) {
  if (path !== "/sign-in/email") return;
  const signedIn = verifiedMfa.safeParse(returned);
  if (!signedIn.success) return;
  securityEvent({
    event: "auth.operation",
    outcome: "success",
    operation: "sign_in",
    targetUserId: signedIn.data.user.id,
  });
}

export function authUserCreated(user: { id: string; emailVerified: boolean }) {
  securityEvent({
    event: "auth.user_created",
    outcome: "success",
    targetUserId: user.id,
    emailVerified: user.emailVerified,
  });
}

export function authSessionChanged(
  event: "auth.session_created" | "auth.session_revoked",
  session: { id: string; userId: string; activeOrganizationId?: string | null },
) {
  if (event === "auth.session_created")
    setSecurityIdentity({
      userId: session.userId,
      sessionId: session.id,
      organizationId: session.activeOrganizationId ?? undefined,
    });
  securityEvent({
    event,
    outcome: "success",
    targetUserId: session.userId,
    sessionId: session.id,
  });
}

export function authAccountChanged(
  event: "auth.account_linked" | "auth.account_unlinked",
  account: { userId: string; providerId: string },
) {
  const provider = ["credential", "google", "microsoft"].includes(account.providerId)
    ? account.providerId
    : "other";
  securityEvent({ event, outcome: "success", targetUserId: account.userId, provider });
}

export function authPasswordChanged(
  event: "auth.password_changed" | "auth.password_reset",
  userId: string,
) {
  securityEvent({ event, outcome: "success", targetUserId: userId });
}

export function authUserUpdated(
  user: { id: string; emailVerified?: boolean; twoFactorEnabled?: boolean; role?: string },
  path?: string,
) {
  let name: string;
  switch (path ?? "") {
    case "/verify-email":
      if (user.emailVerified !== true) return;
      name = "email_verified";
      break;
    case "/two-factor/disable":
      if (user.twoFactorEnabled !== false) return;
      name = "mfa_disabled";
      break;
    case "/two-factor/enable":
    case "/two-factor/verify-totp":
    case "/two-factor/verify-otp":
      if (user.twoFactorEnabled !== true) return;
      name = "mfa_enabled";
      break;
    case "/admin/set-role":
      name = "role_updated";
      break;
    case "/admin/ban-user":
    case "/admin/unban-user":
      name = "ban_updated";
      break;
    default:
      return;
  }
  securityEvent({
    event: "auth.user_updated",
    outcome: "success",
    targetUserId: user.id,
    operation: name,
    role: name === "role_updated" ? user.role : undefined,
  });
}

export function authMembershipChanged(
  operation: "member_added" | "member_removed" | "member_role_updated",
  input: {
    organization: { id: string };
    member: { userId: string; role: string };
    previousRole?: string;
  },
) {
  securityEvent({
    event: "auth.membership_changed",
    outcome: "success",
    operation,
    organizationId: input.organization.id,
    targetUserId: input.member.userId,
    role: input.member.role,
    previousRole: input.previousRole,
  });
}
