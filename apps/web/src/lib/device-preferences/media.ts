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
