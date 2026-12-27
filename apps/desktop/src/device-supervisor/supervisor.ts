import type {
  LocalDeviceMode,
  LocalDeviceStatus,
} from "@substrate/contracts/desktop/local-device-ipc";

export interface DeviceOwner {
  userId: string;
  platformOrigin: string;
  organizationIds: string[];
}
export interface LocalRuntime {
  deviceId: string;
  endpoint: string;
  bootstrapToken: string | null;
}
export interface LocalIdentity {
  installationId: string;
  publicKeyThumbprint: string;
  deviceId: string | null;
  userId: string | null;
  platformOrigin: string | null;
}
export interface OwnedDevice {
  runtime: LocalRuntime;
  stop(): Promise<void>;
  detach(): void;
  alive(): boolean;
}
export interface SupervisorPorts {
  settings(): Promise<{ mode: LocalDeviceMode; backgroundPersistence: boolean }>;
  saveSettings(settings: { mode: LocalDeviceMode; backgroundPersistence: boolean }): Promise<void>;
  owner(): Promise<DeviceOwner | null>;
  legacyInstallationId(): Promise<string | null>;
  discover(owner: DeviceOwner): Promise<LocalRuntime | null>;
  prepare(owner: DeviceOwner): Promise<LocalIdentity>;
  pair(owner: DeviceOwner, identity: LocalIdentity, adoptInstallationId?: string): Promise<void>;
  start(owner: DeviceOwner): Promise<OwnedDevice>;
  service(owner: DeviceOwner, action: "install" | "uninstall"): Promise<void>;
  changed(status: LocalDeviceStatus): void;
}

/** Serializes transitions; ownership is acquired only by spawning, never by discovery. */
export function createDeviceSupervisor(ports: SupervisorPorts) {
  let status: LocalDeviceStatus = {
    mode: "bundled_local",
    state: "stopped",
    ownership: "none",
    deviceId: null,
    endpoint: null,
    bootstrapToken: null,
    backgroundPersistence: false,
    legacyInstallationId: null,
    error: null,
  };
  let initialized = false;
  let owned: OwnedDevice | undefined;
  let principal: string | undefined;
  let serviceOwner: DeviceOwner | undefined;
  let queue = Promise.resolve();
  let closed = false;
  let sessionGeneration = 0;
  const update = (patch: Partial<LocalDeviceStatus>) => {
    const next = { ...status, ...patch };
    if (JSON.stringify(next) === JSON.stringify(status)) return;
    status = next;
    ports.changed(status);
  };
  const clear = () =>
    update({
      state: "stopped",
      ownership: "none",
      deviceId: null,
      endpoint: null,
      bootstrapToken: null,
      legacyInstallationId: null,
      error: null,
    });
  const stopOwned = async (detach = false) => {
    const child = owned;
    if (detach) child?.detach();
    else await child?.stop();
    if (owned === child) owned = undefined;
  };
  const settings = () => ({
    mode: status.mode,
    backgroundPersistence: status.backgroundPersistence,
  });
  const transition = (action: () => Promise<void>) => {
    const result = queue.then(async () => {
      if (closed) return status;
      try {
        if (!initialized) {
          update(await ports.settings());
          initialized = true;
        }
        await action();
      } catch {
        update({
          state: "error",
          endpoint: null,
          bootstrapToken: null,
          error: "This device could not connect. Try reconnecting it.",
        });
      }
      return status;
    });
    queue = result.then(() => {});
    return result;
  };
  async function reconcile(adoptAgents = false) {
    const generation = sessionGeneration;
    if (status.mode === "remote_only") {
      await stopOwned();
      if (status.backgroundPersistence) {
        const owner = serviceOwner ?? (await ports.owner());
        if (!owner) throw new Error("Sign in to stop the background device.");
        await ports.service(owner, "uninstall");
        serviceOwner = undefined;
        update({ backgroundPersistence: false });
        await ports.saveSettings(settings());
      }
      clear();
      return;
    }
    const owner = await ports.owner();
    const key = owner && JSON.stringify([owner.platformOrigin, owner.userId]);
    if (key !== principal) {
      await stopOwned(status.backgroundPersistence);
      principal = key ?? undefined;
      clear();
    }
    if (!owner) return;
    if (owned?.alive()) {
      update({ ...owned.runtime, state: "running", ownership: "bundled", error: null });
      return;
    }
    owned = undefined;
    const discovered = await ports.discover(owner);
    if (discovered) {
      const latest = await ports.owner();
      if (
        generation !== sessionGeneration ||
        latest?.userId !== owner.userId ||
        latest.platformOrigin !== owner.platformOrigin
      ) {
        clear();
        return;
      }
      update({
        ...discovered,
        state: "running",
        ownership: "external",
        error: null,
        legacyInstallationId: null,
      });
      return;
    }
    if (status.mode === "external_local") {
      clear();
      return;
    }
    update({
      state: "starting",
      ownership: "none",
      error: null,
      endpoint: null,
      bootstrapToken: null,
      deviceId: null,
    });
    const identity = await ports.prepare(owner);
    if (
      identity.deviceId &&
      (identity.userId !== owner.userId || identity.platformOrigin !== owner.platformOrigin)
    )
      throw new Error("The local device belongs to another account.");
    if (!identity.deviceId) {
      const legacyInstallationId = await ports.legacyInstallationId();
      if (legacyInstallationId && !adoptAgents) {
        update({ state: "needs_reconnect", legacyInstallationId });
        return;
      }
      await ports.pair(
        owner,
        identity,
        adoptAgents ? (legacyInstallationId ?? undefined) : undefined,
      );
    }
    // Recheck the verified account after pairing before exposing local authority.
    const latest = await ports.owner();
    const ownerChanged =
      !latest || latest.userId !== owner.userId || latest.platformOrigin !== owner.platformOrigin;
    if (generation !== sessionGeneration || ownerChanged) {
      clear();
      return;
    }
    owned = await ports.start(owner);
    if (generation !== sessionGeneration) {
      await stopOwned(status.backgroundPersistence);
      return;
    }
    update({
      ...owned.runtime,
      state: "running",
      ownership: "bundled",
      error: null,
      legacyInstallationId: null,
    });
    if (status.backgroundPersistence) {
      try {
        await stopOwned();
        await ports.service(owner, "install");
        serviceOwner = owner;
        const runtime = await ports.discover(owner);
        if (!runtime) throw new Error("The background device did not start.");
        update({ ...runtime, ownership: "external" });
      } catch {
        // If OS service registration is unavailable, keep a detached bundled daemon alive across quits.
        await stopOwned();
        owned = await ports.start(owner);
        update({ ...owned.runtime, state: "running", ownership: "bundled", error: null });
      }
    }
  }
  return {
    suspend: (stopBackground = false) => {
      sessionGeneration++;
      clear();
      return transition(async () => {
        await stopOwned(!stopBackground && status.backgroundPersistence);
        if (stopBackground && status.backgroundPersistence) {
          const owner = serviceOwner ?? (await ports.owner());
          if (owner) await ports.service(owner, "uninstall");
          serviceOwner = undefined;
        }
        principal = undefined;
      });
    },
    getStatus: () => transition(() => reconcile()),
    setMode: (mode: LocalDeviceMode) =>
      transition(async () => {
        if (mode !== status.mode) {
          await stopOwned();
          update({ mode });
          clear();
          await ports.saveSettings(settings());
        }
        await reconcile();
      }),
    reconnect: (options?: { adoptAgents?: boolean }) =>
      transition(async () => {
        await reconcile(options?.adoptAgents);
      }),
    setBackgroundPersistence: (enabled: boolean) =>
      transition(async () => {
        if (enabled === status.backgroundPersistence) return;
        const owner = await ports.owner();
        if (!owner) throw new Error("Sign in to change this device.");
        if (enabled) {
          if (status.mode !== "bundled_local" || status.ownership !== "bundled")
            throw new Error("Only the bundled device can be installed as a service.");
          await stopOwned();
          await ports.service(owner, "install");
          serviceOwner = owner;
        } else {
          // Uninstall only the service explicitly installed by this shell/account.
          await ports.service(serviceOwner ?? owner, "uninstall");
          serviceOwner = undefined;
        }
        update({ backgroundPersistence: enabled });
        await ports.saveSettings(settings());
        clear();
        await reconcile();
      }),
    shutdown: async () => {
      await queue;
      closed = true;
      await stopOwned(status.backgroundPersistence);
      clear();
    },
  };
}
