import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { useEffect, useSyncExternalStore } from "react";

import { useDeviceRuntime, useDeviceTarget } from "./hooks";
import { transcriptDeviceRoute } from "@/lib/agent-work/transcript/device-routing";
import { agentWorkBridge } from "@/lib/desktop/bridges";

const noSubscribe = () => () => {};
const noSnapshot = () => undefined;

export function useTranscriptDevice(organizationId: string, turn?: AgentWorkTurnView) {
  const runtime = useDeviceRuntime();
  const target = useDeviceTarget(
    organizationId,
    turn?.executionDeviceId ?? undefined,
    turn?.userAgentId,
  );
  const connection =
    turn?.executionDeviceId && target.kind === "device" ? target.connection : undefined;
  const state = useSyncExternalStore(
    connection?.subscribe ?? noSubscribe,
    connection?.getSnapshot ?? noSnapshot,
    noSnapshot,
  );
  useEffect(() => {
    connection?.start();
  }, [connection]);
  const route = transcriptDeviceRoute({
    executionDeviceId: turn?.executionDeviceId,
    devices: runtime.devices,
    connectionStatus: state?.status,
    localDeviceId: runtime.localDeviceId,
    legacyBridge: typeof window !== "undefined" && !!agentWorkBridge(),
  });
  const unreachable =
    turn?.executionDeviceId && target.kind === "unavailable" ? target.message : undefined;
  return { ...route, unavailable: route.unavailable ?? unreachable, target, state };
}
