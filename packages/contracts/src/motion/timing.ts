/**
 * Motion durations shared by the web renderer and the native app, in milliseconds. Curves stay in
 * `apps/web/src/components/styles.css` (`--ease-out`, `--ease-drawer`) and reach native code through
 * `@substrate/design-tokens`.
 */

/** Live arrivals: `fade` for a message row, `rise` for a card that lifts 4px into place. */
export const enterTiming = { fadeMs: 150, riseMs: 200, risePx: 4 } as const;

/** A row leaves with a fade or a 4px drop while its siblings glide into place. */
export const listTiming = {
  exit: {
    fade: { durationMs: 150, dropPx: 0 },
    drop: { durationMs: 200, dropPx: 4 },
  },
  moveMs: 200,
} as const;

export type ListExit = keyof typeof listTiming.exit;

/** A card folds into its result: the height eases while the old content fades out and the new one in. */
export const foldTiming = {
  heightMs: 260,
  outMs: 140,
  inMs: 200,
  inDelayMs: 80,
  inShiftPx: 2,
} as const;

/** Primitive surfaces. Sheets use the drawer curve; everything else uses ease-out. */
export const surfaceTiming = {
  sheet: { openMs: 200, closeMs: 150 },
  dialog: { openMs: 200, closeMs: 150, fromScale: 0.97 },
  menu: { openMs: 150, closeMs: 100, fromScale: 0.97 },
  press: { durationMs: 150, scale: 0.97 },
  switchThumbMs: 200,
} as const;
