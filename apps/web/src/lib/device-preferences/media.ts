import { defineScopedPreference, usePreference } from "./preference";
import { z } from "zod";

export type MediaDevicePreferences = {
  microphoneId: string;
  cameraId: string;
  speakerId: string;
  noiseSuppression: boolean;
};

export type MediaDevicePreferenceKind = "microphoneId" | "cameraId" | "speakerId";

export const mediaDevicePreference = defineScopedPreference<MediaDevicePreferences, string>(
  (userId) => `substrate:${userId}:media-devices`,
  {
    schema: z.object({
      microphoneId: z.string(),
      cameraId: z.string(),
      speakerId: z.string(),
      noiseSuppression: z.boolean(),
    }),
    fallback: { microphoneId: "", cameraId: "", speakerId: "", noiseSuppression: true },
  },
);

/** Call only with the authenticated user's ID, never an anonymous placeholder. */
export function useMediaDevicePreferences(userId: string) {
  return usePreference(mediaDevicePreference(userId));
}

export function setMediaDevicePreference(
  userId: string,
  kind: MediaDevicePreferenceKind,
  deviceId: string,
) {
  const preference = mediaDevicePreference(userId);
  preference.write({ ...preference.read(), [kind]: deviceId });
}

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
