import type { MeetingRing } from "./rings.ts";

/** Pending rings that have not expired by `now`. */
export function pendingMeetingRings(rings: readonly MeetingRing[], now: number) {
  return rings.filter((ring) => ring.state === "pending" && Date.parse(ring.expiresAt) > now);
}

/**
 * Moves each ring's `expiresAt` to the client clock: the ring keeps the lifetime it had at the
 * server's `serverNow`, counted from `receivedAt`. A client clock ahead of the server would
 * otherwise hide a 30 s ring at once.
 */
export function ringsOnClientClock<T extends { rings: MeetingRing[]; serverNow: string }>(
  response: T,
  receivedAt = Date.now(),
): T {
  const skew = receivedAt - Date.parse(response.serverNow);
  return {
    ...response,
    rings: response.rings.map((ring) => ({
      ...ring,
      expiresAt: new Date(Date.parse(ring.expiresAt) + skew).toISOString(),
    })),
  };
}
