import { deviceHttpV1, type DeviceDescriptor } from "@substrate/contracts/device-api";

import { createDeviceApi, type DeviceHandlers } from "../../../apps/agent-device/src/server/api";
import { createDeviceEvents } from "../../../apps/agent-device/src/server/events";
import { createClientSessions } from "../../../apps/agent-device/src/server/sessions";
import { pairingFixture } from "../../../apps/agent-device/src/test-support";
import { createRouterTransport } from "./transport";

export function deviceFixture(
  options: {
    now?: () => number;
    handlers?: Partial<DeviceHandlers>;
    consume?: (jti: string, expiresAt: number) => Promise<boolean>;
  } = {},
) {
  const signed = pairingFixture();
  const events = createDeviceEvents();
  const used = new Set<string>();
  const sessions = createClientSessions({
    state: () => signed.state,
    active: () => true,
    now: options.now,
    consume:
      options.consume ??
      (async (jti) => {
        if (used.has(jti)) return false;
        used.add(jti);
        return true;
      }),
    bootstrapToken: "local-bootstrap-token".repeat(3),
  });
  const descriptor: DeviceDescriptor = {
    deviceId: signed.state.credentials.deviceId,
    protocolVersion: 1,
    runtimeVersion: "test",
    name: "Office computer",
    platform: "linux",
    deviceKind: "standalone_daemon",
    capabilities: { harnesses: [], filesystemBrowse: true, interfacePreview: false },
    ready: true,
  };
  // SAFETY: every operation receives a throwing default; individual tests replace only exercised handlers.
  const handlers = {
    ...Object.fromEntries(
      Object.keys(deviceHttpV1).map((key) => [
        key,
        async () => {
          throw new Error("Unexpected operation");
        },
      ]),
    ),
    homedAgents: async () => [],
    harnessQuota: async () => null,
    mcpCatalogLogos: async () => ({}),
    mcpFavicon: async () => null,
    ...options.handlers,
  } as DeviceHandlers;
  const app = createDeviceApi({
    descriptor: () => descriptor,
    sessions,
    events,
    hosts: ["device.example"],
    origins: [signed.state.platformOrigin],
    handlers,
  });
  const transport = createRouterTransport("https://device.example", app);
  const target = {
    platformOrigin: signed.state.platformOrigin,
    userId: signed.state.userId,
    deviceId: descriptor.deviceId,
    organizationIds: ["org-a"],
    endpoint: transport.origin,
  };
  return {
    ...signed,
    app,
    events,
    sessions,
    descriptor,
    transport,
    target,
    close: () => {
      sessions.revokeAll();
      events.close();
    },
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
