import * as devices from "./core/devices";
import { commit } from "./core/effects";
import { type DatabaseExecutor } from "./core/executor";
import {
  endDeviceLeases,
  endMovedLeasesEffect,
  renewLeases,
} from "./features/agent-work/host/leases/lease";
import { runWorkflow } from "./features/agent-work/workflow";

/** Composition keeps agent-work lifecycle policy out of core device persistence. */
export function createDevicePlatformRepository(db: DatabaseExecutor) {
  const lifecycle: devices.DeviceLifecycle = {
    revoked: async (tx, deviceId) => {
      await endDeviceLeases(tx, deviceId);
    },
    moved: async (tx, agentId, deviceId) => {
      await runWorkflow(endMovedLeasesEffect(tx, agentId, deviceId));
    },
    organizationsRemoved: async (tx, deviceId, organizationIds) => {
      await endDeviceLeases(tx, deviceId, new Date(), organizationIds);
    },
  };
  return {
    list: (userId: string) => devices.listManagedDevices(db, userId),
    owned: (userId: string, id: string) => devices.ownedManagedDevice(db, userId, id),
    organizations: (id: string) => devices.deviceOrganizationIds(db, id),
    authenticate: (token: string) => devices.verifyDeviceAccessToken(db, token),
    createPairing: (input: Parameters<typeof devices.createDevicePairing>[1]) =>
      devices.createDevicePairing(db, input),
    lookupPairing: (code: string, userId: string) => devices.lookupDevicePairing(db, code, userId),
    approvePairing: (
      userId: string,
      id: string,
      input: Parameters<typeof devices.approveDevicePairing>[3],
    ) => commit(db, (tx) => devices.approveDevicePairing(tx, userId, id, input, lifecycle)),
    rejectPairing: (userId: string, id: string) => devices.rejectDevicePairing(db, userId, id),
    exchangePairing: (id: string, code: string) => devices.consumeDevicePairing(db, id, code),
    localPair: (userId: string, input: Parameters<typeof devices.localPairDevice>[2]) =>
      commit(db, (tx) => devices.localPairDevice(tx, userId, input, lifecycle)),
    refresh: (token: string, onRevoked?: (deviceId: string) => void) =>
      devices.rotateDeviceCredential(db, token, onRevoked),
    replaceOrganizations: (userId: string, id: string, ids: string[]) =>
      commit(db, async (tx) => {
        const removed = await devices.replaceDeviceOrganizations(tx, userId, id, ids);
        if (removed.length) await endDeviceLeases(tx, id, new Date(), removed);
      }),
    rename: (userId: string, id: string, customName: string | null) =>
      commit(db, (tx) => devices.updateManagedDeviceName(tx, userId, id, customName)),
    capabilities: (
      userId: string,
      id: string,
      input: Parameters<typeof devices.updateManagedDeviceCapabilities>[3],
      runtimeEpoch?: number,
    ) =>
      commit(db, async (tx) => {
        const device = await devices.updateManagedDeviceCapabilities(
          tx,
          userId,
          id,
          input,
          runtimeEpoch,
        );
        await renewLeases(tx, id);
        return device;
      }),
    revoke: (userId: string, id: string) =>
      commit(db, (tx) => devices.revokeManagedDevice(tx, userId, id, lifecycle)),
  };
}
