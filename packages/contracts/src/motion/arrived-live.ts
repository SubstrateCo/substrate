/** Only items created this close to the moment the view mounted animate in. History never does. */
export const LIVE_WINDOW_MS = 10_000;

export function arrivedLive(mountedAt: number, createdAt: string | Date) {
  return Math.abs(mountedAt - new Date(createdAt).getTime()) < LIVE_WINDOW_MS;
}
