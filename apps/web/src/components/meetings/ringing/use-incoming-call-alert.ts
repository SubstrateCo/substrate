import type { DesktopMeetingAlertAPI } from "@substrate/contracts/desktop/meeting-alert-ipc";

import { useEffect } from "react";

export function useIncomingCallAlert(organizationId: string, ringId: string | undefined) {
  useEffect(() => {
    const desktop: Window & { substrateMeetingAlert?: DesktopMeetingAlertAPI } = window;
    const bridge = desktop.substrateMeetingAlert;
    if (!bridge || !ringId) return;
    void bridge.setIncoming({ organizationId, ringId }).catch(() => {});
    return () => {
      void bridge.setIncoming(null).catch(() => {});
    };
  }, [organizationId, ringId]);
}
