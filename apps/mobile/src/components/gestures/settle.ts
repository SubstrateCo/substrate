/** A release faster than this, in points per second, decides the direction on its own. */
export const FLICK_VELOCITY = 500;
/** A slow release closes the surface once it has travelled this share of its width. */
export const CLOSE_TRAVEL = 0.35;
const MIN_SETTLE_MS = 80;

/**
 * Whether a released drag closes the surface. `travel` and `velocity` are measured toward the
 * closed position, so a negative velocity is a flick back open.
 */
export function settleCloses(travel: number, extent: number, velocity: number) {
  "worklet";
  if (velocity > FLICK_VELOCITY) return true;
  if (velocity < -FLICK_VELOCITY) return false;
  return travel > extent * CLOSE_TRAVEL;
}

/**
 * How long the rest of the motion takes: the contract duration, or less when the finger was
 * already moving faster than that, so a flick never slows down on release.
 */
export function settleDuration(remaining: number, velocity: number, maxMs: number) {
  "worklet";
  const speed = Math.abs(velocity);
  if (speed < 1) return maxMs;
  return Math.max(MIN_SETTLE_MS, Math.min(maxMs, (Math.abs(remaining) / speed) * 1000));
}
