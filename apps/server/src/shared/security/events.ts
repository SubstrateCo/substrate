import { AsyncLocalStorage } from "node:async_hooks";

export type SecurityLog = (line: string) => void;

export type SecurityEvent = {
  event:
    | "http.request"
    | "auth.user_created"
    | "auth.session_created"
    | "auth.session_revoked"
    | "auth.account_linked"
    | "auth.account_unlinked"
    | "auth.password_reset"
    | "auth.password_changed"
    | "auth.user_updated"
    | "auth.membership_changed"
    | "auth.operation"
    | "access.denied"
    | "rate_limit.denied"
    | "operator.action"
    | "schema.field_availability"
    | "security.logging_failed";
  outcome: "success" | "failure" | "denied" | "accepted" | "error";
  reason?: string;
  operation?: string;
  actorEntityId?: string;
  objectKey?: string;
  revision?: number;
  userId?: string;
  organizationId?: string | null;
  sessionId?: string;
  targetUserId?: string;
  status?: number;
  durationMs?: number;
  route?: string;
  method?: string;
  clientIp?: string | null;
  policy?: string;
  provider?: string;
  emailVerified?: boolean;
  role?: string;
  previousRole?: string;
};

type SecurityContext = {
  requestId: string;
  method?: string;
  clientIp?: string | null;
};

type Identity = {
  userId: string;
  organizationId?: string | null;
  sessionId?: string;
};

const contexts = new AsyncLocalStorage<
  SecurityContext & Partial<Identity> & { log: SecurityLog }
>();
const defaultLog: SecurityLog = (line) => console.log(line);

function text(value: string | undefined, limit = 256): string | undefined {
  // oxlint-disable-next-line eslint/no-control-regex -- Strip log injection controls from bounded fields.
  return value?.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "").slice(0, limit);
}

function nullableText(value: string | null | undefined) {
  return value === null ? null : text(value);
}

function finite(value: number | undefined) {
  return Number.isFinite(value) ? value : undefined;
}

const levels = {
  error: "error",
  denied: "warn",
  failure: "warn",
  success: "info",
  accepted: "info",
} as const;

export function withSecurityContext<T>(
  context: SecurityContext,
  work: () => T,
  log?: SecurityLog,
): T {
  return contexts.run(
    {
      requestId: context.requestId,
      method: context.method,
      clientIp: context.clientIp,
      log: log ?? contexts.getStore()?.log ?? defaultLog,
    },
    work,
  );
}

export function setSecurityIdentity(input: Identity): void {
  const context = contexts.getStore();
  if (!context) return;
  context.userId = input.userId;
  context.organizationId = input.organizationId;
  context.sessionId = input.sessionId;
}

export function securityEvent(input: SecurityEvent): void {
  try {
    const context = contexts.getStore();
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      eventId: crypto.randomUUID(),
      schemaVersion: 1,
      service: "api",
      deploymentId: text(process.env.RAILWAY_DEPLOYMENT_ID),
      replicaId: text(process.env.RAILWAY_REPLICA_ID),
      event: text(input.event, 64),
      message: text(input.event, 64),
      level: levels[input.outcome],
      outcome: text(input.outcome, 16),
      requestId: text(context?.requestId),
      method: text(input.method ?? context?.method, 32),
      clientIp: nullableText(input.clientIp !== undefined ? input.clientIp : context?.clientIp),
      userId: text(input.userId ?? context?.userId),
      organizationId: nullableText(
        input.organizationId !== undefined ? input.organizationId : context?.organizationId,
      ),
      sessionId: text(input.sessionId ?? context?.sessionId),
      targetUserId: text(input.targetUserId),
      reason: text(input.reason),
      operation: text(input.operation),
      actorEntityId: text(input.actorEntityId),
      objectKey: text(input.objectKey),
      revision: finite(input.revision),
      status: finite(input.status),
      durationMs: finite(input.durationMs),
      route: text(input.route, 512),
      policy: text(input.policy),
      provider: text(input.provider),
      emailVerified: input.emailVerified,
      role: text(input.role, 64),
      previousRole: text(input.previousRole, 64),
    });
    (context?.log ?? defaultLog)(line);
  } catch {
    try {
      console.error(
        '{"event":"security.logging_failed","message":"security.logging_failed","level":"error","service":"api","outcome":"error"}',
      );
    } catch {
      // Logging must not change the request result.
    }
  }
}
