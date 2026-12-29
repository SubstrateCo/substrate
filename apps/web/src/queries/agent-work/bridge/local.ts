import type { TurnEventView } from "@substrate/contracts/agent-work";

import { queryOptions, skipToken } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import {
  readDeviceUsage,
  readHomedAgents,
  readDeviceRuns,
  readDeviceTranscript,
  deviceWorkAvailable,
} from "@/api/device/agent-work";
import { getDeviceRuntime } from "@/api/device/runtime";

export const localWorkEnabled = (
  userId: string,
  organizationId?: string,
  deviceId?: string,
  agentId?: string,
) =>
  !!userId &&
  (organizationId
    ? deviceWorkAvailable(organizationId, deviceId, agentId)
    : !!getDeviceRuntime().devices.length);

export const usageOptions = (
  userId: string,
  organizationId: string,
  days: 1 | 7 | 30 | 90,
  deviceId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.agentWorkUsage(userId, organizationId, days, deviceId),
    queryFn: () => readDeviceUsage(organizationId, days, deviceId),
    retry: false,
    enabled: localWorkEnabled(userId, organizationId, deviceId) && !!organizationId,
    // Refresh aggregate history on a timer, not on streaming transcript hints.
    staleTime: 60_000,
    refetchInterval: 60_000,
    meta: { refreshError: "Couldn’t refresh agent usage" },
  });

export const homedAgentsOptions = (userId: string, organizationId: string, deviceId?: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkHomed(userId, organizationId, deviceId),
    queryFn: () => readHomedAgents(organizationId, deviceId),
    retry: false,
    enabled: localWorkEnabled(userId, organizationId, deviceId),
  });

export const turnRunsOptions = (
  userId: string,
  organizationId: string,
  turnId: string,
  deviceId?: string,
  agentId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.agentWorkTurnRuns(userId, organizationId, turnId, deviceId, agentId),
    queryFn: () => readDeviceRuns(organizationId, turnId, agentId, deviceId),
    retry: false,
    enabled: localWorkEnabled(userId, organizationId, deviceId, agentId),
  });

export const turnEventsOptions = (
  userId: string,
  organizationId: string,
  turnId?: string,
  deviceId?: string,
  agentId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.agentWorkTurnEvents(
      userId,
      organizationId,
      turnId ?? "",
      deviceId,
      agentId,
    ),
    // The append-only loader already shares every old event and the whole array when idle.
    structuralSharing: false,
    queryFn: turnId
      ? ({ client, queryKey, signal }) =>
          readDeviceTranscript(
            organizationId,
            turnId,
            agentId,
            deviceId,
            signal,
            client.getQueryData<TurnEventView[]>(queryKey),
          )
      : skipToken,
    retry: false,
    enabled: localWorkEnabled(userId, organizationId, deviceId, agentId),
  });
