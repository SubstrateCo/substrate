import {
  agentCatalogSchema,
  harnessCatalog,
  type HarnessCatalog,
} from "@substrate/contracts/agents";
import { appIds } from "@substrate/contracts/apps";

import { accountKey } from "../storage/state.ts";
import type { PlatformClient } from "./client.ts";
import { z } from "zod";

export class HarnessAccessDenied extends Error {}
type AuthorityListener = (reason?: HarnessAccessDenied | "reconnect") => void;
export class DeviceAuthority {
  generation = 0;
  private listeners = new Set<AuthorityListener>();
  private cachedCatalog: Promise<HarnessCatalog> | undefined;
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
    this.cachedCatalog = undefined;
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
    if (this.cachedCatalog) return this.cachedCatalog;
    const pending = Promise.allSettled(
      this.client.state().credentials.organizationIds.map(async (organizationId) => {
        const query = new URLSearchParams({ organizationId });
        const schema = agentCatalogSchema.omit({ serverUrl: true });
        return this.client.call(`/agents/host/catalog?${query.toString()}`, schema);
      }),
    ).then((results) => {
      const catalogs = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      if (!catalogs.length && results.length) throw new Error("Workspace catalogs unavailable.");
      // Retry incomplete catalogs on the next read rather than caching an outage indefinitely.
      if (catalogs.length !== results.length && this.cachedCatalog === pending)
        this.cachedCatalog = undefined;
      return harnessCatalog({
        agents: catalogs.flatMap((c) => c.agents),
        organizations: catalogs.flatMap((c) => c.organizations),
        runSettings: catalogs.flatMap((c) => c.runSettings),
        serverUrl: this.client.state().platformOrigin,
      });
    });
    this.cachedCatalog = pending;
    pending.catch(() => {
      if (this.cachedCatalog === pending) this.cachedCatalog = undefined;
    });
    return pending;
  }
  async catalogFor(organizationId: string) {
    this.requireOrganization(organizationId);
    const catalog = await this.catalog();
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
