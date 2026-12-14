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
  const idleSeconds = 600;
  let suspended = false;
  let previous: PresenceActivity | undefined;
  const idle = () => powerMonitor.getSystemIdleTime() >= idleSeconds;
  function sample(away: boolean) {
    const activity = away ? "away" : "active";
    if (activity === previous) return;
    previous = activity;
    onChange(activity);
  }
  // Windows can deliver lock and suspend after unlock and resume. Each poll checks
  // the lock again; a poll that runs means the machine is awake.
  function poll() {
    suspended = false;
    const state = powerMonitor.getSystemIdleState(idleSeconds);
    sample(state === "locked" || state === "idle" || (state !== "active" && idle()));
  }
  const listeners: Record<PowerEvent, () => void> = {
    "lock-screen": () => sample(true),
    "unlock-screen": () => sample(suspended || idle()),
    suspend: () => {
      suspended = true;
      sample(true);
    },
    resume: poll,
  };
  for (const event of powerEvents) powerMonitor.on(event, listeners[event]);
  poll();
  const timer = schedule(poll);
  return () => {
    cancel(timer);
    for (const event of powerEvents) powerMonitor.removeListener(event, listeners[event]);
  };
}
