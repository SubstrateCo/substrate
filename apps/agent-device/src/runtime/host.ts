import {
  createAgentWorkRuntime,
  createAgentWorkServer,
  createHostApi,
  createServerCall,
  type AgentWorkRuntime,
  type HarnessPort,
} from "@substrate/agent-host";
import { AgentWorkStore } from "@substrate/client-storage/agent-work";
import type { AgentWorkChange } from "@substrate/contracts/agent-work/desktop";
import type { HarnessEvent } from "@substrate/contracts/harness-runtime";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import type { DeviceAuthority } from "../platform/authority.ts";
import { createAccountResources } from "./account-resources.ts";
import { Effect } from "effect";

export const startAutonomousHost = Effect.fn("device.startAutonomousHost")(function* (options: {
  authority: DeviceAuthority;
  installationId: string;
  path: string;
  migrationsDirectory?: string;
  device: { name: string; platform: string };
  harness: HarnessPort;
  notify(organizationId: string, change: AgentWorkChange): void;
}) {
  const { authority } = options;
  const client = authority.client;
  const call = createServerCall({
    backend: client.state().platformOrigin,
    fetchAPI: client.fetchAPI,
  });
  const serverFor = (organizationId?: string) =>
    createAgentWorkServer({
      call,
      installationId: options.installationId,
      catalog: () =>
        organizationId === undefined ? authority.catalog() : authority.catalogFor(organizationId),
    });
  const server = serverFor();
  const host = createHostApi({ call, installationId: options.installationId });
  const resources = yield* createAccountResources({
    openStore: () => AgentWorkStore.open(options.path, options.migrationsDirectory),
    heartbeat: () => server.heartbeat(),
    log: console.warn,
  });
  let realtimeLive = false;
  const changeWaiters = new Map<string, Set<() => void>>();
  const wake = (organizationId?: string) => {
    for (const [id, listeners] of changeWaiters)
      if (!organizationId || id === organizationId) for (const listener of listeners) listener();
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => wake()));
  const runtimes = resources.runtimes;
  for (const organizationId of client.state().credentials.organizationIds) {
    const workspace = serverFor(organizationId);
    const runtime = createAgentWorkRuntime(
      {
        organizationId,
        store: resources.store,
        server: workspace,
        host,
        harness: options.harness,
        agents: {
          all: () => workspace.catalog(),
          get: async (id) => (await workspace.catalog()).find((a) => a.id === id),
          invalidate: () => authority.invalidateCatalog(),
        },
        enabledApps: async () => (await authority.appSettings(organizationId)).enabledApps,
        now: Date.now,
        log: console.warn,
        transportAvailable: client.active,
      },
      {
        device: options.device,
        every: resources.every,
        later: resources.later,
        realtimeLive: () => realtimeLive,
        notify: (change) => options.notify(organizationId, change),
      },
    );
    runtimes.set(organizationId, runtime);
  }
  const runtimeFor = (organizationId: string): AgentWorkRuntime => {
    authority.requireOrganization(organizationId);
    const runtime = runtimes.get(organizationId);
    if (!runtime) throw new Error("Workspace runtime unavailable.");
    return runtime;
  };
  const receive = (event: RealtimeUpdate) => {
    if (event.type === "status") {
      realtimeLive &&= event.status === "connected";
      if (!realtimeLive) wake();
    }
    if (event.type === "ready") {
      realtimeLive = true;
      authority.invalidate("reconnect");
      for (const runtime of runtimes.values())
        void runtime.sync({ agentsChanged: true }).catch(console.warn);
    }
    if (event.type !== "change") return;
    if (event.domain === "access" || event.domain === "session") {
      client.fence();
      return;
    }
    if (event.domain === "agents" || event.domain === "organization") {
      authority.invalidateCatalog();
      for (const runtime of runtimes.values()) runtime.agentsChanged();
    }
    if (event.domain === "agent-work") {
      wake(event.workOrganizationId);
      for (const [organizationId, runtime] of runtimes)
        if (!event.workOrganizationId || event.workOrganizationId === organizationId)
          runtime.hint();
    }
  };
  return {
    ...resources,
    server,
    runtimeFor,
    receive,
    nextChange(organizationId: string, milliseconds: number): Promise<void> | null {
      authority.requireOrganization(organizationId);
      if (!realtimeLive) return null;
      return new Promise((resolve) => {
        let listeners = changeWaiters.get(organizationId);
        if (!listeners) changeWaiters.set(organizationId, (listeners = new Set()));
        const finish = () => {
          clearTimeout(timer);
          listeners.delete(finish);
          if (!listeners.size) changeWaiters.delete(organizationId);
          resolve();
        };
        const timer = setTimeout(finish, milliseconds);
        timer.unref();
        listeners.add(finish);
      });
    },
    onHarnessEvent: (event: HarnessEvent) =>
      runtimes.get(event.organizationId)?.onHarnessEvent(event),
    start: () => Promise.all([...runtimes.values()].map((runtime) => runtime.start())),
  };
});
export type AutonomousHost = Effect.Success<ReturnType<typeof startAutonomousHost>>;
