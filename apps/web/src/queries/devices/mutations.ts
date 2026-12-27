import type { ApprovePairingInput } from "@substrate/contracts/device-api";

import { useQueryClient } from "@tanstack/react-query";

import { useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import {
  platformOrigin,
  revokeDeviceConnection,
  disconnectDeviceConnection,
} from "@/api/device/runtime";
import {
  approveDevicePairing,
  rejectDevicePairing,
  renameDevice,
  revokeDevice,
  updateDeviceOrganizations,
} from "@/api/devices/requests";

export function useDeviceMutations(userId: string) {
  const client = useQueryClient();
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.managedDevices(platformOrigin(), userId) }),
      client.invalidateQueries({ queryKey: queryKeys.agents(userId) }),
    ]);
  return {
    rename: useSettlingMutation(
      ({ id, customName }: { id: string; customName: string | null }) =>
        renameDevice(id, customName),
      refresh,
    ),
    organizations: useSettlingMutation(
      async ({ id, organizationIds }: { id: string; organizationIds: string[] }) => {
        const result = await updateDeviceOrganizations(id, organizationIds);
        disconnectDeviceConnection(id, organizationIds);
        client.removeQueries({
          predicate: ({ queryKey }) => queryKey.includes("device") && queryKey.includes(id),
        });
        return result;
      },
      refresh,
    ),
    revoke: useSettlingMutation(async (id: string) => {
      const result = await revokeDevice(id);
      revokeDeviceConnection(id);
      client.removeQueries({
        predicate: ({ queryKey }) => queryKey.includes("device") && queryKey.includes(id),
      });
      return result;
    }, refresh),
    approve: useSettlingMutation(
      ({ id, input }: { id: string; input: ApprovePairingInput }) =>
        approveDevicePairing(id, input),
      refresh,
    ),
    reject: useSettlingMutation((id: string) => rejectDevicePairing(id), refresh),
  };
}
