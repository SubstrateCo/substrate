import { useCallback, useEffect, useState } from "react";

export function useMediaDevices() {
  const [state, setState] = useState<{ devices: MediaDeviceInfo[]; error: boolean }>({
    devices: [],
    error: false,
  });
  // Rejects when the list fails, so callers can report the cause.
  const refresh = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setState({ devices, error: false });
    } catch (cause) {
      setState((previous) => ({ ...previous, error: true }));
      throw cause;
    }
  }, []);
  // Insecure contexts and some embedded environments have no media devices.
  const supported = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices);
  useEffect(() => {
    if (!supported) return;
    const scan = () => void refresh().catch(() => {});
    // oxlint-disable-next-line react/set-state-in-effect -- Enumerate external hardware asynchronously; this does not start capture.
    scan();
    navigator.mediaDevices.addEventListener("devicechange", scan);
    return () => navigator.mediaDevices.removeEventListener("devicechange", scan);
  }, [refresh, supported]);
  return { ...state, refresh };
}
