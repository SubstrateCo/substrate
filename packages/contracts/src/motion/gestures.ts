/*
 * Touch gesture contracts shared by the web phone layout and the native app. The helpers carry the
 * "worklet" directive so native gesture callbacks can call them on the UI thread; on the web the
 * directive is inert.
 */

/** A hold on a message opens its actions. */
export const longPressContract = {
  holdMs: 450,
  /** The row highlights only once the press has lasted this long, so taps and scrolls do not flash. */
  feedbackMs: 120,
  moveTolerancePx: 10,
  /** A press this soon after a scroll is the finger stopping a momentum scroll. */
  scrollSettleMs: 150,
} as const;

export function longPressMoved(dx: number, dy: number) {
  "worklet";
  return Math.hypot(dx, dy) > longPressContract.moveTolerancePx;
}

/** A horizontal swipe on a row reveals a label underneath and commits past a threshold. */
export const rowSwipeContract = { lockPx: 12, axisRatio: 1.5, maxPx: 120, commitPx: 80 } as const;

/**
 * Decides the axis once the finger has moved past `lockPx`: `true` for a horizontal swipe, `false`
 * for a scroll, `undefined` while it is still too early to tell.
 */
export function rowSwipeAxis(dx: number, dy: number): boolean | undefined {
  "worklet";
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= rowSwipeContract.lockPx) return undefined;
  return Math.abs(dx) > Math.abs(dy) * rowSwipeContract.axisRatio;
}

export function rowSwipeOffset(dx: number) {
  "worklet";
  return Math.max(-rowSwipeContract.maxPx, Math.min(rowSwipeContract.maxPx, dx));
}

export function rowSwipeCommits(dx: number) {
  "worklet";
  return Math.abs(dx) >= rowSwipeContract.commitPx;
}
