import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../keys";
import { managedDevicesOptions } from "./options";
import { localDeviceBridge } from "@/lib/desktop/bridges";

export const localDeviceOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.localDevice(userId),
    queryFn: () => localDeviceBridge()!.getStatus(),
    enabled: !!userId && !!localDeviceBridge(),
    refetchInterval: 30_000,
    retry: false,
  });

export function useLocalDevice(userId: string) {
  const client = useQueryClient();
  const query = useQuery(localDeviceOptions(userId));
  useEffect(
    () =>
      localDeviceBridge()?.onStatusChange((status) => {
        const previous = client.getQueryData(localDeviceOptions(userId).queryKey);
        client.setQueryData(queryKeys.localDevice(userId), status);
        if (previous?.deviceId !== status.deviceId)
          void client.invalidateQueries({ queryKey: managedDevicesOptions(userId).queryKey });
      }),
    [client, userId],
  );
  return query;
}

export function useLocalDeviceAction(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      action: (
        bridge: NonNullable<ReturnType<typeof localDeviceBridge>>,
      ) => ReturnType<NonNullable<ReturnType<typeof localDeviceBridge>>["getStatus"]>,
    ) => {
      const bridge = localDeviceBridge();
      if (!bridge) throw new Error("Open the desktop app to manage this device.");
      const status = await action(bridge);
      client.setQueryData(queryKeys.localDevice(userId), status);
      if (status.error) throw new Error(status.error);
      return status;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: managedDevicesOptions(userId).queryKey }),
  });
}
