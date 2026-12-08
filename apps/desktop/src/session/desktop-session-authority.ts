import {
  agentCatalogSchema,
  harnessCatalog,
  type HarnessCatalog,
} from "@substrate/contracts/agents";
import { appIds, type AppId } from "@substrate/contracts/apps";
import { harnessIdSchema } from "@substrate/contracts/harness-runtime";

import { createHash } from "node:crypto";
import { z } from "zod";

const verifiedSessionSchema = z.object({
  user: z.object({ id: z.string().min(1), emailVerified: z.literal(true) }),
  session: z.object({
    activeOrganizationId: harnessIdSchema,
  }),
});
const catalogSchema = z.object({ success: z.literal(true), data: agentCatalogSchema });
const appSettingsSchema = z.object({
  success: z.literal(true),
  data: z.object({
    organizationId: z.string(),
    // A newer server may report apps this build does not know; they are skipped, not an error.
    enabledApps: z.array(z.string()).transform((apps) => apps.filter(isAppId)),
  }),
});

const isAppId = (app: string): app is AppId => appIds.some((known) => known === app);

export class HarnessAccessDenied extends Error {}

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
  backend: string;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
};

export class DesktopSessionAuthority {
  generation = 0;
  private lifetime = new AbortController();
  identity: string | undefined;
  private verified: Promise<Authorization> | undefined;
  private verifiedAt = 0;
  private invalidated = false;
  private cachedCatalog: Promise<HarnessCatalog> | undefined;
  private cachedApps = new Map<string, Promise<z.output<typeof appSettingsSchema>["data"]>>();
  private listeners = new Set<() => void>();
  private options: AuthorityOptions;
  constructor(options: AuthorityOptions) {
    this.options = options;
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  invalidate() {
    this.generation++;
    this.lifetime.abort(new Error("Session changed."));
    this.lifetime = new AbortController();
    this.invalidated = true;
    this.verified = undefined;
    this.cachedCatalog = undefined;
    this.cachedApps.clear();
    this.identity = undefined;
    for (const listener of this.listeners) listener();
  }

  invalidateCatalog() {
    this.cachedCatalog = undefined;
    this.cachedApps.clear();
  }

  /** The app settings of an organization the account is a member of, active or not. */
  appSettings(organizationId: string) {
    const cached = this.cachedApps.get(organizationId);
    if (cached) return cached;
    const generation = this.generation;
    const pending = this.readAppSettings(organizationId).then((settings) => {
      if (generation !== this.generation) throw new Error("Session changed.");
      return settings;
    });
    this.cachedApps.set(organizationId, pending);
    pending.catch(() => {
      if (this.cachedApps.get(organizationId) === pending) this.cachedApps.delete(organizationId);
    });
    return pending;
  }

  async readAppSettings(organizationId: string, caller?: AbortSignal) {
    const signal = caller ? AbortSignal.any([this.lifetime.signal, caller]) : this.lifetime.signal;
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
    if (!response.ok) throw new Error("App settings unavailable.");
    const { data } = appSettingsSchema.parse(await response.json());
    signal.throwIfAborted();
    if (data.organizationId !== organizationId) throw new Error("Invalid app settings.");
    return data;
  }

  async confirm(auth: Authorization, caller?: AbortSignal) {
    const signal = caller ? AbortSignal.any([this.lifetime.signal, caller]) : this.lifetime.signal;
    signal.throwIfAborted();
    const latest = await readVerifiedSession(
      this.options.fetchAPI,
      this.options.backend,
      false,
      signal,
    );
    signal.throwIfAborted();
    // Agents run in every organization they are homed for, so only an account change matters.
    if (latest.user.id !== auth.userId) throw new HarnessAccessDenied("Account changed.");
  }

  verify(): Promise<Authorization> {
    if (this.verified && Date.now() - this.verifiedAt < sessionVerificationMs) return this.verified;
    const generation = this.generation;
    this.verifiedAt = Date.now();
    const pending = this.readAuthorization(this.invalidated, this.lifetime.signal).then((auth) => {
      if (generation !== this.generation) throw new Error("Session changed.");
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
    const generation = this.generation;
    const pending = (this.cachedCatalog ??= this.readCatalog().then((catalog) => {
      if (generation !== this.generation) throw new Error("Session changed.");
      return catalog;
    }));
    pending.catch(() => {
      if (this.cachedCatalog === pending) this.cachedCatalog = undefined;
    });
    return pending;
  }

  private async readCatalog() {
    const options = this.options;
    const response = await options.fetchAPI(new URL("/api/v1/agents/list", options.backend).href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allOrganizations: true }),
      redirect: "error",
    });
    if (deniedStatuses.has(response.status)) {
      this.invalidate();
      throw new HarnessAccessDenied("Catalog access ended.");
    }
    if (!response.ok) throw new Error("Catalog unavailable.");
    const result = catalogSchema.parse(await response.json());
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
