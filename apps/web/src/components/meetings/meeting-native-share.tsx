import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media";

import { useEffect, useState } from "react";

import { MeetingSharePicker } from "@/components/meetings/meeting-share-picker";

export function MeetingNativeShare() {
  const desktopWindow: Window & { substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  const [request, setRequest] = useState<ScreenCaptureRequest | null>(null);
  useEffect(() => {
    if (!bridge) return;
    return bridge.onScreenCaptureRequest(setRequest);
  }, [bridge]);
  if (!request || !bridge) return null;
  return (
    <MeetingSharePicker
      key={request.requestId}
      request={request}
      onSelect={(sourceId) => {
        setRequest(null);
        void bridge.selectScreenCapture({ requestId: request.requestId, sourceId });
      }}
    />
  );
}
