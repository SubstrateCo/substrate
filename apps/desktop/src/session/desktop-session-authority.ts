import {
  agentCatalogSchema,
  harnessCatalog,
  type HarnessCatalog,
} from "@substrate/contracts/agents";
import { appIds, type AppId } from "@substrate/contracts/apps";
import { harnessIdSchema } from "@substrate/contracts/harness-runtime";

import { Cause, Clock, Data, Effect, Exit, Fiber, Scope } from "effect";
import { createHash } from "node:crypto";
import { z } from "zod";

const verifiedSessionSchema = z.object({
  user: z.object({ id: z.string().min(1), emailVerified: z.literal(true) }),
  session: z.object({
    activeOrganizationId: harnessIdSchema,
  }),
});
const catalogSchema = z.object({ success: z.literal(true), data: agentCatalogSchema });
const organizationNamesSchema = z.array(z.object({ id: harnessIdSchema, name: z.string().min(1) }));
const appSettingsSchema = z.object({
  success: z.literal(true),
  data: z.object({
    organizationId: z.string(),
    enabledApps: z.array(z.string()).transform((apps) => apps.filter(isAppId)),
  }),
});

const isAppId = (app: string): app is AppId => appIds.some((known) => known === app);

export class HarnessAccessDenied extends Error {
  invalidatedGeneration?: number;
}

type SessionListener = (reason?: HarnessAccessDenied | "reconnect") => void;

class SessionReadError extends Data.TaggedError("SessionReadError")<{ cause: unknown }> {}

/**
 * Owner decision D8: how long a verified session serves local agent work without a new check.
 * Session, access and organization hints, socket ready and any denied server call clear it at once.
 */
export const sessionVerificationMs = 5 * 60_000;

const deniedStatuses = new Set([401, 403, 404]);

async function readVerifiedSession(
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>,
  backend: string,
  disableCookieCache = false,
  signal?: AbortSignal,
) {
  const url = new URL("/api/auth/get-session", backend);
  if (disableCookieCache) url.searchParams.set("disableCookieCache", "true");
  const response = await fetchAPI(url.href, {
    method: "GET",
    redirect: "error",
    signal,
  });
  signal?.throwIfAborted();
  if (deniedStatuses.has(response.status)) throw new HarnessAccessDenied("Session ended.");
  if (!response.ok) throw new Error("Session unavailable.");
  const result = verifiedSessionSchema.safeParse(await response.json());
  signal?.throwIfAborted();
  if (!result.success) throw new HarnessAccessDenied("Session is not verified.");
  return result.data;
}

type AuthorityOptions = {
  clock?: Clock.Clock;
  backend: string;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
};

export class DesktopSessionAuthority {
  generation = 0;
  private lifetime = Scope.makeUnsafe();
  identity: string | undefined;
  private verified: Promise<Authorization> | undefined;
  private verifiedAt = 0;
  private invalidated = false;
  private cachedCatalog: Promise<HarnessCatalog> | undefined;
  private cachedOrganizationNames: Promise<z.output<typeof organizationNamesSchema>> | undefined;
  private cachedApps = new Map<string, Promise<z.output<typeof appSettingsSchema>["data"]>>();
  private listeners = new Set<SessionListener>();
  private options: AuthorityOptions;
  constructor(options: AuthorityOptions) {
    this.options = options;
  }

  /** Interrupt the wait as well as the transport when the session or caller goes away. */
  private async read<A>(
    kind: "session" | "configuration",
    request: (signal: AbortSignal) => Promise<A>,
    caller?: AbortSignal,
  ) {
    caller?.throwIfAborted();
    const lifetime = this.lifetime;
    const task = Effect.tryPromise({
      try: request,
      catch: (cause) => new SessionReadError({ cause }),
    }).pipe(Effect.timeout(kind === "session" ? "10 seconds" : "30 seconds"));
    const clock = this.options.clock;
    const timed = clock ? Effect.provideService(task, Clock.Clock, clock) : task;
    const fiber = Fiber.runIn(Effect.runFork(timed, { signal: caller }), lifetime);
    const exit = await Effect.runPromise(Fiber.await(fiber));
    if (lifetime !== this.lifetime) throw new Error("Session changed.");
    caller?.throwIfAborted();
    if (Exit.isFailure(exit)) {
      const error = Cause.squash(exit.cause);
      throw error instanceof SessionReadError ? error.cause : error;
    }
    return exit.value;
  }

  onChange(listener: SessionListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  invalidate(reason?: HarnessAccessDenied | "reconnect") {
    this.generation++;
    const previous = this.lifetime;
    this.lifetime = Scope.makeUnsafe();
    this.invalidated = true;
    this.verified = undefined;
    this.invalidateCatalog();
    this.identity = undefined;
    Effect.runFork(Scope.close(previous, Exit.void));
    for (const listener of this.listeners) listener(reason);
  }

  invalidateCatalog() {
    this.cachedCatalog = undefined;
    this.cachedOrganizationNames = undefined;
    this.cachedApps.clear();
  }

  /** Existing membership API, read in main rather than trusting renderer-provided names. */
  organizationNames() {
    if (this.cachedOrganizationNames) return this.cachedOrganizationNames;
    const generation = this.generation;
    const pending = this.read("configuration", async (signal) => {
      const response = await this.options.fetchAPI(
        new URL("/api/auth/organization/list", this.options.backend).href,
        { method: "GET", redirect: "error", signal },
      );
      signal.throwIfAborted();
      if (deniedStatuses.has(response.status))
        throw new HarnessAccessDenied("Organization access ended.");
      if (!response.ok) throw new Error("Organization names unavailable.");
      const names = organizationNamesSchema.parse(await response.json());
      signal.throwIfAborted();
      return names;
    });
    this.cachedOrganizationNames = pending;
    pending.catch((error: Error) => {
      if (this.cachedOrganizationNames === pending) this.cachedOrganizationNames = undefined;
      if (generation === this.generation && error instanceof HarnessAccessDenied)
        this.invalidate(error);
    });
    return pending;
  }

  /** The app settings of an organization the account is a member of, active or not. */
  appSettings(organizationId: string) {
    const cached = this.cachedApps.get(organizationId);
    if (cached) return cached;
    const pending = this.readAppSettings(organizationId);
    this.cachedApps.set(organizationId, pending);
    pending.catch(() => {
      if (this.cachedApps.get(organizationId) === pending) this.cachedApps.delete(organizationId);
    });
    return pending;
  }

  readAppSettings(organizationId: string, caller?: AbortSignal) {
    return this.read(
      "configuration",
      (signal) => this.fetchAppSettings(organizationId, signal),
      caller,
    );
  }

  private async fetchAppSettings(organizationId: string, signal: AbortSignal) {
    const url = new URL("/api/v1/organizations/host/apps", this.options.backend);
    url.searchParams.set("organizationId", organizationId);
    const response = await this.options.fetchAPI(url.href, {
      method: "GET",
      redirect: "error",
      signal,
    });
    signal.throwIfAborted();
    if (deniedStatuses.has(response.status))
      throw new HarnessAccessDenied("App settings access ended.");
    if (!response.ok) throw new Error(`App settings unavailable (HTTP ${response.status}).`);
    const { data } = appSettingsSchema.parse(await response.json());
    signal.throwIfAborted();
    if (data.organizationId !== organizationId) throw new Error("Invalid app settings.");
    return data;
  }

  async confirm(auth: Authorization, caller?: AbortSignal) {
    const latest = await this.read(
      "session",
      (signal) => readVerifiedSession(this.options.fetchAPI, this.options.backend, false, signal),
      caller,
    );
    if (latest.user.id !== auth.userId) throw new HarnessAccessDenied("Account changed.");
  }

  verify(): Promise<Authorization> {
    const now = this.options.clock?.currentTimeMillisUnsafe() ?? Date.now();
    if (this.verified && now - this.verifiedAt < sessionVerificationMs) return this.verified;
    this.verifiedAt = now;
    const pending = this.read("session", (signal) =>
      this.readAuthorization(this.invalidated, signal),
    ).then((auth) => {
      if (this.verified !== pending) throw new Error("Session changed.");
      this.invalidated = false;
      this.identity = auth.identity;
      return auth;
    });
    this.verified = pending;
    pending.catch(() => {
      if (this.verified === pending) this.verified = undefined;
    });
    return pending;
  }

  private async readAuthorization(disableCookieCache: boolean, signal: AbortSignal) {
    const options = this.options;
    const data = await readVerifiedSession(
      options.fetchAPI,
      options.backend,
      disableCookieCache,
      signal,
    );
    signal.throwIfAborted();
    const organizationId = data.session.activeOrganizationId;
    const membershipURL = new URL("/api/auth/organization/get-active-member-role", options.backend);
    membershipURL.searchParams.set("organizationId", organizationId);
    const membership = await options.fetchAPI(membershipURL.href, {
      method: "GET",
      redirect: "error",
      signal,
    });
    signal.throwIfAborted();
    if (deniedStatuses.has(membership.status))
      throw new HarnessAccessDenied("Organization membership ended.");
    if (!membership.ok) throw new Error("Organization unavailable.");
    if (!z.object({ role: z.string().min(1) }).safeParse(await membership.json()).success)
      throw new HarnessAccessDenied("Organization membership ended.");
    const accountKey = createHash("sha256")
      .update(JSON.stringify([new URL(options.backend).origin, data.user.id]))
      .digest("hex");
    return { accountKey, organizationId, userId: data.user.id, identity: accountKey };
  }

  /** One organization's agents and their run settings, from the account-wide catalog. */
  async catalogFor(organizationId: string): Promise<HarnessCatalog> {
    const catalog = await this.catalog();
    const agents = catalog.agents.filter((agent) => agent.organizationId === organizationId);
    const ids = new Set(agents.map((agent) => agent.id));
    return {
      agents,
      organizations: catalog.organizations.filter((entry) => entry.id === organizationId),
      runSettings: catalog.runSettings.filter((entry) => ids.has(entry.agentId)),
    };
  }

  /** Every harness agent of the account, in all its organizations. */
  catalog() {
    if (this.cachedCatalog) return this.cachedCatalog;
    const generation = this.generation;
    const pending = this.read("configuration", (signal) => this.readCatalog(signal));
    this.cachedCatalog = pending;
    pending.catch((error: Error) => {
      if (this.cachedCatalog === pending) this.cachedCatalog = undefined;
      if (generation === this.generation && error instanceof HarnessAccessDenied) {
        error.invalidatedGeneration = generation + 1;
        this.invalidate(error);
      }
    });
    return pending;
  }

  private async readCatalog(signal: AbortSignal) {
    const options = this.options;
    const response = await options.fetchAPI(new URL("/api/v1/agents/list", options.backend).href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allOrganizations: true }),
      redirect: "error",
      signal,
    });
    signal.throwIfAborted();
    if (deniedStatuses.has(response.status)) {
      throw new HarnessAccessDenied("Catalog access ended.");
    }
    if (!response.ok) throw new Error("Catalog unavailable.");
    const result = catalogSchema.parse(await response.json());
    signal.throwIfAborted();
    // The desktop runs harness agents only; an external agent's provider runs it.
    return harnessCatalog(result.data);
  }
}

export interface Authorization {
  accountKey: string;
  organizationId: string;
  userId: string;
  identity: string;
}
