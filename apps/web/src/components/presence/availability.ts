import type { PresencePreferences } from "@substrate/contracts/presence";

import { z } from "zod";

export const availabilityChoiceSchema = z.enum(["automatic", "hour", "today", "away", "offline"]);
export type AvailabilityChoice = z.infer<typeof availabilityChoiceSchema>;

export function availabilityChange(
  choice: AvailabilityChoice,
  now = new Date(),
): Pick<PresencePreferences, "mode" | "expiresAt"> {
  if (choice === "automatic" || choice === "offline") return { mode: choice, expiresAt: null };
  if (choice === "away") return { mode: "away", expiresAt: null };
  const until = new Date(now);
  if (choice === "hour") until.setTime(until.getTime() + 60 * 60 * 1000);
  else until.setHours(23, 59, 59, 999);
  return { mode: "away", expiresAt: until.toISOString() };
}

export function availabilityChoice(preferences: PresencePreferences): AvailabilityChoice {
  if (preferences.mode !== "away") return preferences.mode;
  if (!preferences.expiresAt) return "away";
  const until = new Date(preferences.expiresAt);
  return until.getHours() === 23 && until.getMinutes() === 59 ? "today" : "hour";
}
