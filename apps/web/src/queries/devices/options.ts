import { queryOptions, skipToken } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { platformOrigin } from "@/api/device/runtime";
import { listManagedDevices, lookupDevicePairing } from "@/api/devices/requests";

export const managedDevicesOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.managedDevices(platformOrigin(), userId),
    queryFn: ({ signal }) => listManagedDevices(signal),
    enabled: !!userId,
    staleTime: 15_000,
    refetchInterval: 30_000,
    meta: { refreshError: "Couldn’t refresh devices" },
  });

export const devicePairingOptions = (userId: string, code: string) =>
  queryOptions({
    queryKey: [...queryKeys.managedDevices(platformOrigin(), userId), "pairing", code],
    queryFn: code ? ({ signal }) => lookupDevicePairing(code, signal) : skipToken,
    retry: false,
    staleTime: 0,
  });
