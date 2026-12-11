export function createScreenCaptureIntent<Frame>(now: () => number = Date.now) {
  let intent: { frame: Frame; expires: number; permitted: boolean } | undefined;
  const live = () => intent !== undefined && now() < intent.expires;
  return {
    begin(frame: Frame) {
      if (live() && intent?.frame !== frame) return false;
      intent = { frame, expires: now() + 5_000, permitted: false };
      return true;
    },
    permit(frame: Frame) {
      if (!live() || intent?.frame !== frame || intent.permitted) return false;
      intent.permitted = true;
      return true;
    },
    take(frame: Frame) {
      if (!live() || intent?.frame !== frame || !intent.permitted) return false;
      intent = undefined;
      return true;
    },
    cancel() {
      intent = undefined;
    },
  };
}
