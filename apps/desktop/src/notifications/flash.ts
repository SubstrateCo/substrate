import type { NotificationFlashMode } from "@substrate/contracts/notifications/preferences";

interface FlashWindow {
  flashFrame(flag: boolean): void;
  once(event: "focus", listener: () => void): void;
}

const awaitingFocus = new WeakSet<FlashWindow>();

export function flashNotification(
  frame: FlashWindow | undefined,
  flash: NotificationFlashMode,
  power: { getSystemIdleTime(): number },
) {
  if (!frame || flash === "never" || (flash === "idle" && power.getSystemIdleTime() < 10)) return;
  // A call alert can stop flashing independently. Reassert it for each new notification.
  frame.flashFrame(true);
  if (awaitingFocus.has(frame)) return;
  awaitingFocus.add(frame);
  frame.once("focus", () => {
    awaitingFocus.delete(frame);
    frame.flashFrame(false);
  });
}
