import { desktopInstallationHeader } from "@substrate/contracts/desktop/links";
import type { createRepositories } from "@substrate/database";

import type { AuthSessionAPI } from "../../auth/session-api";
import { respond } from "../http";
import { userLimit } from "../rate-limit/http";
import type { RateLimiter } from "../rate-limit/types";
import { setSecurityIdentity } from "../security/events";
import { ServiceError, serviceResult } from "../service-result";
import type {
  AuthSession,
  DeviceScope,
  IdentityScope,
  InstallationScope,
  SettingsScope,
  UserScope,
  WorkspaceScope,
} from "./types";
import { requireVerified, requireWorkspace } from "./workspace";
import type { Context, Env, Input, ValidationTargets } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

type Repositories = Pick<
  ReturnType<typeof createRepositories>,
  "forSession" | "forVerifiedOwner" | "forOwnerDevices" | "forDeviceSession"
>;
export type ScopeEnv<S = WorkspaceScope> = Env & {
  Variables: { scope: S; session?: AuthSession; rateLimitChecked?: boolean };
};

export interface ScopeDependencies {
  api: AuthSessionAPI;
  repositories: Repositories;
  rateLimiter: RateLimiter;
}

type ScopeInput = { organizationId?: string; installationId?: string; expectedUserId?: string };
type ValidatedScopeInput = { out: Record<keyof ValidationTargets, ScopeInput> };

export function createScopes(deps: ScopeDependencies) {
  function securitySession(session: AuthSession | null) {
    if (session)
      setSecurityIdentity({
        userId: session.user.id,
        sessionId: session.session.id,
        organizationId: session.session.activeOrganizationId ?? null,
      });
    return session;
  }
  async function admitUser<S, I extends Input>(
    c: Context<ScopeEnv<S>, string, I>,
    session: AuthSession | null,
  ) {
    if (!session || c.get("rateLimitChecked")) return;
    await userLimit(deps.rateLimiter, c, session.user.id);
    c.set("rateLimitChecked", true);
  }
  function identity(headers: Headers, result: AuthSession | null): IdentityScope {
    securitySession(result);
    const session = requireVerified(result);
    const installationId = z.uuid().safeParse(headers.get(desktopInstallationHeader)).data;
    const userId = session.user.id;
    return {
      session,
      userId,
      organizationId: session.session.activeOrganizationId ?? null,
      installationId,
    };
  }
  function requireInstallation(scope: IdentityScope, expected: string | undefined) {
    if (!scope.installationId || scope.installationId !== expected)
      throw new ServiceError("FORBIDDEN", "Invalid desktop installation.");
    return scope.installationId;
  }
  /** `identity` has just required the session's verified email, so the owner is not read again. */
  function user(scope: IdentityScope): UserScope {
    const owner = deps.repositories.forVerifiedOwner({
      userId: scope.userId,
      installationId: scope.installationId,
      organizationId: scope.organizationId,
    });
    return { ...scope, owner };
  }
  /**
   * The desktop host runs agents of every organization it is home for, not only the active one.
   * Its calls name their organization; membership, checked when the repositories resolve, is
   * what authorizes them.
   */
  function namedOrganization(input: ScopeInput) {
    if (!input.organizationId) throw new ServiceError("INVALID_INPUT", "Name an organization.");
    return input.organizationId;
  }
  async function workspace(
    headers: Headers,
    result: AuthSession | null,
    expected?: string,
    anyMembership = false,
    allowLocked = false,
  ): Promise<WorkspaceScope> {
    const scope = identity(headers, result);
    const organizationId = anyMembership
      ? namedOrganization({ organizationId: expected })
      : requireWorkspace(expected ?? scope.organizationId ?? "", scope.organizationId);
    const repositories = await deps.repositories.forSession(
      { userId: scope.userId, organizationId },
      { allowLocked },
    );
    setSecurityIdentity({
      userId: scope.userId,
      sessionId: scope.session.session.id,
      organizationId,
    });
    return { ...scope, organizationId, repositories };
  }
  function readSession(headers: Headers) {
    return deps.api.getSession({
      headers,
      query: {
        // Better Auth's own endpoint owns renewal and delivers the updated cookies.
        disableRefresh: true,
      },
    });
  }
  function middleware<S>(
    resolve: (headers: Headers, input: ScopeInput, session: AuthSession | null) => Promise<S>,
    target?: keyof ValidationTargets,
  ) {
    return createMiddleware<ScopeEnv<S>, string, ValidatedScopeInput>(async (c, next) => {
      const input = target ? c.req.valid(target) : {};
      const result = await serviceResult(async () => {
        const session = securitySession(c.get("session") ?? (await readSession(c.req.raw.headers)));
        await admitUser(c, session);
        if (input.expectedUserId && session && input.expectedUserId !== session.user.id)
          throw new ServiceError("FORBIDDEN", "The signed-in account changed.");
        return resolve(c.req.raw.headers, input, session);
      });
      if (!result.success) return respond(c, result);
      c.set("scope", result.data);
      await next();
    });
  }
  return {
    operator: () =>
      createMiddleware<ScopeEnv<IdentityScope>>(async (c, next) => {
        const result = await serviceResult(async () => {
          const scope = identity(
            c.req.raw.headers,
            await deps.api.getSession({
              headers: c.req.raw.headers,
              query: { disableRefresh: true, disableCookieCache: true },
            }),
          );
          await admitUser(c, scope.session);
          return scope;
        });
        if (!result.success) return respond(c, result);
        c.set("scope", result.data);
        await next();
      }),
    /**
     * Rejects a request without a verified session from its headers alone, before a large body is
     * parsed. A scope that needs body input runs after validation and reuses this session.
     */
    authenticated: () =>
      createMiddleware<ScopeEnv<unknown>>(async (c, next) => {
        const result = await serviceResult(async () => {
          const session = requireVerified(securitySession(await readSession(c.req.raw.headers)));
          await admitUser(c, session);
          return session;
        });
        if (!result.success) return respond(c, result);
        c.set("session", result.data);
        await next();
      }),
    settings: () =>
      middleware(async (headers, _input, session): Promise<SettingsScope> => {
        const organizationId = session?.session.activeOrganizationId;
        const role =
          session?.user.emailVerified && organizationId
            ? (await deps.api.getActiveMemberRole({ headers, query: { organizationId } })).role
            : null;
        return { session, role };
      }),
    identity: () => middleware(async (headers, _input, session) => identity(headers, session)),
    user: () => middleware(async (headers, _input, session) => user(identity(headers, session))),
    installation: (target: keyof ValidationTargets) =>
      middleware(async (headers, input, session): Promise<InstallationScope> => {
        const scope = identity(headers, session);
        const installationId = requireInstallation(scope, input.installationId);
        const devices = deps.repositories.forOwnerDevices({
          userId: scope.userId,
          installationId,
          organizationId: scope.organizationId,
        });
        return { ...scope, installationId, devices };
      }, target),
    /** The active workspace. A workspace locked for billing answers `BILLING_REQUIRED`. */
    workspace: (target?: keyof ValidationTargets) =>
      middleware(
        (headers, input, session) => workspace(headers, session, input.organizationId),
        target,
      ),
    /**
     * The active workspace, also while it is locked for billing. Only the `billing` routes use
     * it: they show the lock and let the owner pay.
     */
    billing: (target?: keyof ValidationTargets) =>
      middleware(
        (headers, input, session) => workspace(headers, session, input.organizationId, false, true),
        target,
      ),
    /** A workspace the request names, active or not, for the desktop host's agent calls. */
    member: (target: keyof ValidationTargets) =>
      middleware(
        (headers, input, session) => workspace(headers, session, input.organizationId, true),
        target,
      ),
    device: (target: keyof ValidationTargets) =>
      middleware(async (headers, input, session): Promise<DeviceScope> => {
        const scope = identity(headers, session);
        const organizationId = namedOrganization(input);
        const installationId = requireInstallation(scope, input.installationId);
        const device = await deps.repositories.forDeviceSession({
          userId: scope.userId,
          organizationId,
          installationId,
        });
        setSecurityIdentity({
          userId: scope.userId,
          sessionId: scope.session.session.id,
          organizationId,
        });
        return { ...scope, organizationId, installationId, device };
      }, target),
  };
}
export type Scopes = ReturnType<typeof createScopes>;
