const dayMs = 24 * 60 * 60_000;

/**
 * Whole days left in a trial, counted on the server's clock: any part of a day counts as a day,
 * so the last day reads 1, not 0.
 */
export function trialDaysLeft(trialEndsAt: string, serverNow: string) {
  return Math.max(0, Math.ceil((Date.parse(trialEndsAt) - Date.parse(serverNow)) / dayMs));
}
