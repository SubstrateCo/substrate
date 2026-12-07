/// <reference lib="dom" />

/** Keep the saved choice, but use the system default while that device is unavailable. */
export function resolveMediaDeviceId(
  savedId: string,
  kind: MediaDeviceKind,
  devices: readonly Pick<MediaDeviceInfo, "deviceId" | "kind">[],
) {
  return devices.some((device) => device.kind === kind && device.deviceId === savedId)
    ? savedId
    : "";
}

export function mediaInputConstraint(deviceId: string): true | MediaTrackConstraints {
  return deviceId ? { deviceId: { exact: deviceId } } : true;
}

export function mediaVideoConstraints(deviceId: string): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { ideal: 24, max: 30 },
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  return constraints;
}

export function mediaScreenConstraints(): MediaTrackConstraints {
  return {
    width: { max: 1920 },
    height: { max: 1080 },
    frameRate: { ideal: 15, max: 15 },
  };
}

export function mediaAudioConstraints(
  deviceId: string,
  noiseSuppression = true,
): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    noiseSuppression,
    echoCancellation: true,
    autoGainControl: true,
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  return constraints;
}
