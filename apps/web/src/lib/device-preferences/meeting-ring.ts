import { defineScopedPreference, usePreference } from "./preference";
import { z } from "zod";

export const meetingRingPreference = defineScopedPreference(
  (userId: string) => `substrate:${userId}:meeting-ring`,
  {
    schema: z.object({ volume: z.number().min(0).max(100), speakerId: z.string() }),
    fallback: { volume: 80, speakerId: "" },
  },
);

export function useMeetingRingPreferences(userId: string) {
  return usePreference(meetingRingPreference(userId));
}
