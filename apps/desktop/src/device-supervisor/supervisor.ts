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
  /** The process is owned before discovery finishes, so shutdown can cancel startup. */
  runtime: Promise<LocalRuntime>;
  stop(): Promise<void>;
  detach(): Promise<void>;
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
  service(
    owner: DeviceOwner | null,
    action: "install" | "uninstall" | "prepare-update",
  ): Promise<LocalRuntime | void>;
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
  let ownedReady = false;
  let principal: string | undefined;
  let serviceOwner: DeviceOwner | undefined;
  let queue = Promise.resolve();
  let closed = false;
  let closing: Promise<void> | undefined;
  let preparingUpdate = false;
  let updatePreparation: Promise<void> | undefined;
  let sessionGeneration = 0;
  const currentGeneration = (generation: number) => !closed && generation === sessionGeneration;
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
    const ready = ownedReady;
    owned = undefined;
    ownedReady = false;
    if (detach && ready) await child?.detach();
    else await child?.stop();
  };
  const settings = () => ({
    mode: status.mode,
    backgroundPersistence: status.backgroundPersistence,
  });
  const transition = (action: () => Promise<void>) => {
    const generation = sessionGeneration;
    const result = queue.then(async () => {
      if (!currentGeneration(generation) || preparingUpdate) return status;
      try {
        if (!initialized) {
          const saved = await ports.settings();
          if (!currentGeneration(generation)) return status;
          update(saved);
          initialized = true;
        }
        if (currentGeneration(generation)) await action();
      } catch {
        if (!currentGeneration(generation)) return status;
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
  async function uninstallService(owner: DeviceOwner) {
    if (
      serviceOwner &&
      (serviceOwner.userId !== owner.userId || serviceOwner.platformOrigin !== owner.platformOrigin)
    )
      throw new Error("Another account owns this background device.");
    await ports.service(owner, "uninstall");
    serviceOwner = undefined;
  }
  async function enterRemoteOnly() {
    const generation = sessionGeneration;
    if (status.backgroundPersistence) {
      const owner = await ports.owner();
      if (!currentGeneration(generation)) return;
      if (!owner) throw new Error("Sign in to stop the background device.");
      await uninstallService(owner);
      if (!currentGeneration(generation)) return;
    }
    await stopOwned();
    if (!currentGeneration(generation)) return;
    const changed = status.mode !== "remote_only" || status.backgroundPersistence;
    clear();
    if (changed) {
      update({ mode: "remote_only", backgroundPersistence: false });
      await ports.saveSettings(settings());
    }
  }
  async function reconcile(adoptAgents = false) {
    const generation = sessionGeneration;
    const current = () => currentGeneration(generation);
    if (status.mode === "remote_only") return enterRemoteOnly();
    const owner = await ports.owner();
    if (!current()) return;
    const key = owner && JSON.stringify([owner.platformOrigin, owner.userId]);
    if (key !== principal) {
      await stopOwned(status.backgroundPersistence);
      if (!current()) return;
      principal = key ?? undefined;
      clear();
    }
    if (!owner) return;
    if (status.state === "needs_reconnect" && !adoptAgents) return;
    if (owned?.alive()) {
      const runtime = await owned.runtime;
      if (current()) update({ ...runtime, state: "running", ownership: "bundled", error: null });
      return;
    }
    owned = undefined;
    const discovered = await ports.discover(owner);
    if (!current()) return;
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
    if (!current()) return;
    if (
      identity.deviceId &&
      (identity.userId !== owner.userId || identity.platformOrigin !== owner.platformOrigin)
    )
      throw new Error("The local device belongs to another account.");
    if (!identity.deviceId) {
      const legacyInstallationId = await ports.legacyInstallationId();
      const latest = await ports.owner();
      if (
        !current() ||
        latest?.userId !== owner.userId ||
        latest.platformOrigin !== owner.platformOrigin
      ) {
        clear();
        return;
      }
      try {
        await ports.pair(owner, identity, legacyInstallationId ?? undefined);
      } catch (error) {
        if (!current()) return;
        if (!legacyInstallationId) throw error;
        update({
          state: "needs_reconnect",
          legacyInstallationId,
          error: "This device could not reconnect its agents. Try reconnecting it.",
        });
        return;
      }
    }
    // Recheck the verified account after pairing before exposing local authority.
    const latest = await ports.owner();
    const ownerChanged =
      !latest || latest.userId !== owner.userId || latest.platformOrigin !== owner.platformOrigin;
    if (!current() || ownerChanged) {
      clear();
      return;
    }
    let service: LocalRuntime | null = null;
    if (status.backgroundPersistence) {
      try {
        const installed = await ports.service(owner, "install");
        if (!current()) return;
        serviceOwner = owner;
        service = installed || null;
      } catch {
        service = null;
      }
      if (!current()) return;
      service ??= await ports.discover(owner);
      if (!current()) return;
      const verified = await ports.owner();
      if (!current()) return;
      if (verified?.userId !== owner.userId || verified.platformOrigin !== owner.platformOrigin) {
        clear();
        return;
      }
    }
    const runtime = service ?? (await startOwned(owner, generation));
    if (!runtime || !current()) return;
    update({
      ...runtime,
      state: "running",
      ownership: service ? "external" : "bundled",
      error: null,
      legacyInstallationId: null,
    });
  }
  async function startOwned(owner: DeviceOwner, generation: number) {
    const child = await ports.start(owner);
    void child.runtime.catch(() => {});
    if (!currentGeneration(generation)) {
      await child.stop();
      return;
    }
    owned = child;
    ownedReady = false;
    try {
      const runtime = await child.runtime;
      if (!currentGeneration(generation)) {
        await stopOwned();
        return;
      }
      ownedReady = true;
      return runtime;
    } catch (error) {
      await stopOwned();
      throw error;
    }
  }
  return {
    prepareUpdate: () => {
      if (updatePreparation) return updatePreparation;
      preparingUpdate = true;
      const result = queue.then(async () => {
        if (closed) throw new Error("This device is already shutting down.");
        await ports.service(serviceOwner ?? null, "prepare-update");
        serviceOwner = undefined;
      });
      updatePreparation = result.catch((error) => {
        preparingUpdate = false;
        updatePreparation = undefined;
        throw error;
      });
      queue = updatePreparation.catch(() => {});
      return updatePreparation;
    },
    suspend: (stopBackground = false) => {
      const generation = ++sessionGeneration;
      const stopped = stopOwned(!stopBackground && status.backgroundPersistence);
      clear();
      return transition(async () => {
        await stopped;
        if (stopBackground && status.backgroundPersistence) {
          const owner = await ports.owner();
          if (owner && currentGeneration(generation)) await uninstallService(owner);
        }
        principal = undefined;
      });
    },
    getStatus: () => transition(() => reconcile()),
    setMode: (mode: LocalDeviceMode) =>
      transition(async () => {
        if (mode === "remote_only") return enterRemoteOnly();
        const generation = sessionGeneration;
        if (mode !== status.mode) {
          await stopOwned();
          if (!currentGeneration(generation)) return;
          update({ mode });
          clear();
          await ports.saveSettings(settings());
        }
        if (currentGeneration(generation)) await reconcile();
      }),
    reconnect: (options?: { adoptAgents?: boolean }) =>
      transition(async () => {
        await reconcile(options?.adoptAgents);
      }),
    setBackgroundPersistence: (enabled: boolean) =>
      transition(async () => {
        if (enabled === status.backgroundPersistence) return;
        const generation = sessionGeneration;
        const owner = await ports.owner();
        if (!currentGeneration(generation)) return;
        if (!owner) throw new Error("Sign in to change this device.");
        if (enabled) {
          if (status.mode !== "bundled_local" || status.ownership !== "bundled")
            throw new Error("Only the bundled device can be installed as a service.");
          await stopOwned();
          if (!currentGeneration(generation)) return;
          await ports.service(owner, "install");
          if (!currentGeneration(generation)) return;
          serviceOwner = owner;
        } else {
          // Uninstall only the service explicitly installed by this shell/account.
          await uninstallService(owner);
          if (!currentGeneration(generation)) return;
        }
        update({ backgroundPersistence: enabled });
        await ports.saveSettings(settings());
        if (!currentGeneration(generation)) return;
        clear();
        await reconcile();
      }),
    shutdown: (options?: { forUpdate?: boolean }) => {
      if (closing) return closing;
      closed = true;
      sessionGeneration++;
      const stopped = stopOwned(!options?.forUpdate && status.backgroundPersistence);
      closing = Promise.all([queue, stopped]).then(() => clear());
      return closing;
    },
  };
}
