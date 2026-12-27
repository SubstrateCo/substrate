import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect } from "react";

import { agentCatalogQueryOptions } from "../agents/catalog";
import { useLocalDevice } from "../devices/local-device";
import { managedDevicesOptions } from "../devices/options";
import { createDeviceEventBatcher, invalidateDeviceEventQueries } from "./events";
import { matchesDeviceQuery } from "./keys";
import {
  deviceConnections,
  deviceConnectionChanged,
  getDeviceRuntime,
  platformOrigin,
  resolveDevice,
  setDeviceIdentity,
  syncDeviceHomes,
  syncManagedDevices,
  syncLocalDeviceStatus,
} from "@/api/device/runtime";

export function useDeviceSessionSync(userId: string, organizationId: string) {
  const client = useQueryClient();
  const devices = useQuery(managedDevicesOptions(userId));
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const local = useLocalDevice(userId);
  useEffect(() => {
    setDeviceIdentity(userId, organizationId);
  }, [userId, organizationId]);
  useEffect(() => {
    if (local.data) syncLocalDeviceStatus(userId, local.data);
    if (!devices.data) return;
    if (catalog.data)
      syncDeviceHomes(
        userId,
        new Map(
          catalog.data.runSettings.flatMap((entry) =>
            entry.homeDevice ? [[entry.agentId, entry.homeDevice.id] as const] : [],
          ),
        ),
      );
    const previous = getDeviceRuntime().devices;
    syncManagedDevices(userId, devices.data);
    for (const old of previous) {
      const next = devices.data.find((device) => device.deviceId === old.deviceId);
      const accessChanged = !next || next.revokedAt || old.runtimeEpoch !== next.runtimeEpoch;
      if (accessChanged)
        client.removeQueries({
          predicate: ({ queryKey }) =>
            matchesDeviceQuery(queryKey, {
              platformOrigin: platformOrigin(),
              userId,
              deviceId: old.deviceId,
            }),
        });
    }
    const unsubscribe: Array<() => void> = [];
    for (const device of devices.data) {
      if (device.revokedAt) {
        client.removeQueries({
          predicate: ({ queryKey }) =>
            matchesDeviceQuery(queryKey, {
              platformOrigin: platformOrigin(),
              userId,
              deviceId: device.deviceId,
            }),
        });
        continue;
      }
      const org = device.organizationIds[0];
      if (!org) continue;
      const target = resolveDevice(org, device.deviceId);
      if (target.kind !== "device") continue;
      const batcher = createDeviceEventBatcher(target.connection.target, (matches) => {
        invalidateDeviceEventQueries(client, matches);
      });
      unsubscribe.push(
        target.connection.subscribe(() => {
          const status = target.connection.getSnapshot().status;
          if (status === "revoked" || status === "unauthorized") {
            client.removeQueries({
              predicate: ({ queryKey }) => matchesDeviceQuery(queryKey, target.connection.target),
            });
            deviceConnectionChanged();
          }
        }),
        target.connection.subscribeEvents((event) => batcher.receive(event)),
        () => {
          batcher.flush();
          batcher.dispose();
        },
      );
      target.connection.start();
    }
    return () => {
      for (const stop of unsubscribe) stop();
    };
  }, [client, devices.data, userId, catalog.data, local.data]);
  useEffect(
    () => () => {
      if (userId) deviceConnections.disconnectAll();
    },
    [userId],
  );
}
