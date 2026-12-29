import {
  agentCatalogSchema,
  harnessCatalog,
  type HarnessCatalog,
} from "@substrate/contracts/agents";
import { appIds } from "@substrate/contracts/apps";

import { accountKey } from "../storage/state.ts";
import type { PlatformClient } from "./client.ts";
import { Cache, Cause, Duration, Effect, Exit, Schema } from "effect";
import { z } from "zod";

const workspaceCatalog = agentCatalogSchema.omit({ serverUrl: true });

class CatalogError extends Schema.TaggedError<CatalogError, { readonly brand: unique symbol }>()(
  "CatalogError",
  { cause: Schema.Defect() },
) {}

export class HarnessAccessDenied extends Error {}
type AuthorityListener = (reason?: HarnessAccessDenied | "reconnect") => void;
export class DeviceAuthority {
  generation = 0;
  private listeners = new Set<AuthorityListener>();
  private readonly catalogs = Effect.runSync(
    Cache.makeWith(
      (organizationId: string) =>
        Effect.tryPromise({
          try: () => this.loadCatalog(organizationId),
          catch: (cause) => new CatalogError({ cause }),
        }),
      {
        capacity: Infinity,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
      },
    ),
  );
  constructor(readonly client: PlatformClient) {}
  get identity(): string | undefined {
    if (!this.client.active()) return undefined;
    const state = this.client.state();
    if (!state.credentials.organizationIds[0]) return undefined;
    return `${accountKey(state.platformOrigin, state.userId)}:${state.credentials.runtimeEpoch}`;
  }
  onChange(listener: AuthorityListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  invalidate(reason?: HarnessAccessDenied | "reconnect") {
    this.generation++;
    this.invalidateCatalog();
    for (const listener of this.listeners) listener(reason);
  }
  invalidateCatalog() {
    Effect.runSync(Cache.invalidateAll(this.catalogs));
  }
  async verify() {
    if (!this.client.active()) throw new HarnessAccessDenied("Device access ended.");
    const state = this.client.state();
    const organizationId = state.credentials.organizationIds[0];
    if (!organizationId) throw new HarnessAccessDenied("Device has no workspace grants.");
    const key = accountKey(state.platformOrigin, state.userId);
    return {
      accountKey: key,
      identity: `${key}:${state.credentials.runtimeEpoch}`,
      userId: state.userId,
      organizationId,
    };
  }
  async confirm(auth: Authorization, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if ((await this.verify()).identity !== auth.identity)
      throw new HarnessAccessDenied("Device changed.");
  }
  async catalog(): Promise<HarnessCatalog> {
    const results = await Promise.allSettled(
      this.client.state().credentials.organizationIds.map((id) => this.catalogFor(id)),
    );
    const catalogs = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    if (!catalogs.length && results.length) throw new Error("Workspace catalogs unavailable.");
    return {
      agents: catalogs.flatMap((c) => c.agents),
      organizations: catalogs.flatMap((c) => c.organizations),
      runSettings: catalogs.flatMap((c) => c.runSettings),
    };
  }
  async catalogFor(organizationId: string) {
    this.requireOrganization(organizationId);
    const exit = await Effect.runPromiseExit(Cache.get(this.catalogs, organizationId));
    if (Exit.isSuccess(exit)) return exit.value;
    const error = Cause.squash(exit.cause);
    if (error instanceof CatalogError && error.cause instanceof Error) throw error.cause;
    throw error;
  }
  private async loadCatalog(organizationId: string): Promise<HarnessCatalog> {
    const query = new URLSearchParams({ organizationId });
    const data = await this.client.call(
      `/agents/host/catalog?${query.toString()}`,
      workspaceCatalog,
    );
    const catalog = harnessCatalog({ ...data, serverUrl: this.client.state().platformOrigin });
    const agents = catalog.agents.filter((a) => a.organizationId === organizationId);
    const ids = new Set(agents.map((a) => a.id));
    return {
      agents,
      organizations: catalog.organizations.filter((o) => o.id === organizationId),
      runSettings: catalog.runSettings.filter((s) => ids.has(s.agentId)),
    };
  }
  async organizationNames() {
    return (await this.catalog()).organizations;
  }
  requireOrganization(organizationId: string) {
    if (
      !this.client.active() ||
      !this.client.state().credentials.organizationIds.includes(organizationId)
    )
      throw new HarnessAccessDenied("Workspace access denied.");
  }
  async appSettings(organizationId: string) {
    this.requireOrganization(organizationId);
    return this.client.call(
      `/organizations/host/apps?${new URLSearchParams({ organizationId }).toString()}`,
      z.object({ organizationId: z.string(), enabledApps: z.array(z.enum(appIds)) }),
    );
  }
}

export type Authorization = Awaited<ReturnType<DeviceAuthority["verify"]>>;
