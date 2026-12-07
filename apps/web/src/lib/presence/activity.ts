import type { PresenceActivity } from "@substrate/contracts/presence";

export interface BrowserPresenceDocument extends Pick<
  EventTarget,
  "addEventListener" | "removeEventListener"
> {
  readonly visibilityState: DocumentVisibilityState;
}

export function createBrowserPresenceActivity({
  onChange,
  document: page = document,
  now = Date.now,
  schedule = (callback, delay) => setTimeout(callback, delay),
  cancel = clearTimeout,
}: {
  onChange: (activity: PresenceActivity) => void;
  document?: BrowserPresenceDocument;
  now?: () => number;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}) {
  const idleAfter = 600_000;
  let lastInteraction = now();
  let previous: PresenceActivity | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  function sample() {
    if (stopped) return;
    if (timer !== undefined) cancel(timer);
    const remaining = lastInteraction + idleAfter - now();
    const activity = page.visibilityState === "visible" && remaining > 0 ? "active" : "away";
    if (activity !== previous) {
      previous = activity;
      onChange(activity);
    }
    if (activity === "active") timer = schedule(sample, remaining);
  }
  function interaction() {
    if (page.visibilityState !== "visible") return;
    const time = now();
    // High-frequency scroll/touch events update the local deadline at most once a second.
    if (previous === "active" && time - lastInteraction < 1_000) return;
    lastInteraction = time;
    if (previous !== "active") sample();
  }
  function visibility() {
    if (page.visibilityState === "visible") lastInteraction = now();
    sample();
  }
  const events = ["pointerdown", "keydown", "touchstart", "scroll"] as const;
  for (const event of events)
    page.addEventListener(event, interaction, { passive: true, capture: event === "scroll" });
  page.addEventListener("visibilitychange", visibility);
  sample();
  return {
    stop() {
      stopped = true;
      if (timer !== undefined) cancel(timer);
      for (const event of events) page.removeEventListener(event, interaction, event === "scroll");
      page.removeEventListener("visibilitychange", visibility);
    },
  };
}
