/**
 * Decides when returning to the window repairs missed hints: after the window was blurred or
 * hidden for at least `awayMs`, or after the socket status changed. A short switch away and back
 * reads nothing: hints kept arriving meanwhile. `continuous` tells the reconcile that the socket
 * status did not change, so the socket delivered every hint while the person was away.
 */
export function createReturnReconcile(
  reconcile: (options: { continuous: boolean }) => void,
  { awayMs = 5 * 60_000, now = Date.now }: { awayMs?: number; now?: () => number } = {},
) {
  let awaySince: number | undefined;
  let statusChanged = false;
  return {
    leave() {
      awaySince ??= now();
    },
    statusChange() {
      statusChanged = true;
    },
    back() {
      const away = awaySince;
      awaySince = undefined;
      if (!statusChanged && (away === undefined || now() - away < awayMs)) return;
      const continuous = !statusChanged;
      statusChanged = false;
      reconcile({ continuous });
    },
  };
}
