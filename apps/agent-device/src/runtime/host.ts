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
    onDenied: client.fence,
  });
  const server = createAgentWorkServer({
    call,
    installationId: options.installationId,
    catalog: () => authority.catalog(),
  });
  const host = createHostApi({ call, installationId: options.installationId });
  const resources = yield* createAccountResources({
    openStore: () => AgentWorkStore.open(options.path, options.migrationsDirectory),
    heartbeat: () => server.heartbeat(),
    log: console.warn,
  });
  let realtimeLive = false;
  const runtimes = resources.runtimes;
  for (const organizationId of client.state().credentials.organizationIds) {
    const all = async () =>
      (await server.catalog()).filter((a) => a.organizationId === organizationId);
    const runtime = createAgentWorkRuntime(
      {
        organizationId,
        store: resources.store,
        server,
        host,
        harness: options.harness,
        agents: {
          all,
          get: async (id) => (await all()).find((a) => a.id === id),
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
    if (event.type === "status") realtimeLive &&= event.status === "connected";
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
    if (event.domain === "agent-work")
      for (const [organizationId, runtime] of runtimes)
        if (!event.workOrganizationId || event.workOrganizationId === organizationId)
          runtime.hint();
  };
  return {
    ...resources,
    server,
    runtimeFor,
    receive,
    onHarnessEvent: (event: HarnessEvent) =>
      runtimes.get(event.organizationId)?.onHarnessEvent(event),
    start: () => Promise.all([...runtimes.values()].map((runtime) => runtime.start())),
  };
});
export type AutonomousHost = Effect.Success<ReturnType<typeof startAutonomousHost>>;
