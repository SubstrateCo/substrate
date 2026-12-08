import type { PresenceActivity } from "@substrate/contracts/presence";

const powerEvents = ["lock-screen", "unlock-screen", "suspend", "resume"] as const;
type PowerEvent = (typeof powerEvents)[number];

export interface PresencePowerMonitor {
  getSystemIdleTime(): number;
  getSystemIdleState(idleThreshold: number): string;
  on(event: PowerEvent, listener: () => void): void;
  removeListener(event: PowerEvent, listener: () => void): void;
}

export function createDesktopPresenceActivity({
  powerMonitor,
  onChange,
  schedule = (callback) => setInterval(callback, 15_000),
  cancel = clearInterval,
}: {
  powerMonitor: PresencePowerMonitor;
  onChange: (activity: PresenceActivity) => void;
  schedule?: (callback: () => void) => ReturnType<typeof setInterval>;
  cancel?: (timer: ReturnType<typeof setInterval>) => void;
}) {
  let locked = powerMonitor.getSystemIdleState(600) === "locked";
  let suspended = false;
  let previous: PresenceActivity | undefined;
  function sample() {
    const activity =
      locked || suspended || powerMonitor.getSystemIdleTime() >= 600 ? "away" : "active";
    if (activity === previous) return;
    previous = activity;
    onChange(activity);
  }
  const listeners: Record<PowerEvent, () => void> = {
    "lock-screen": () => {
      locked = true;
      sample();
    },
    "unlock-screen": () => {
      locked = false;
      sample();
    },
    suspend: () => {
      suspended = true;
      sample();
    },
    resume: () => {
      suspended = false;
      locked = powerMonitor.getSystemIdleState(600) === "locked";
      sample();
    },
  };
  for (const event of powerEvents) powerMonitor.on(event, listeners[event]);
  sample();
  // Windows can deliver lock and suspend after unlock and resume. The flags they set then
  // never clear, so each poll reads the lock state again; a poll that runs means the machine is awake.
  const timer = schedule(() => {
    suspended = false;
    locked = powerMonitor.getSystemIdleState(600) === "locked";
    sample();
  });
  return () => {
    cancel(timer);
    for (const event of powerEvents) powerMonitor.removeListener(event, listeners[event]);
  };
}
