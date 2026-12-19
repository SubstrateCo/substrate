import { defineMachine } from "@substrate/contracts/state-machine";

const states = ["opening", "following", "reading", "unseen"] as const;
const machine = defineMachine({
  states,
  terminal: [],
  events: {
    nearLatest: { from: states, to: "following" },
    away: { from: ["opening", "following"], to: "reading" },
    history: { from: states, to: "reading" },
    arrival: { from: ["reading"], to: "unseen" },
  },
});

export type ScrollMode = (typeof states)[number];
export type ScrollEvent = "scroll" | "layout";
export type ScrollSnapshot = {
  mode: ScrollMode;
  top: number;
  bottom: number;
  height: number;
  width: number;
  olderPage: boolean;
  lastId?: string;
};

const followDistance = 100;

export function measuredMode(
  previous: ScrollSnapshot,
  below: number,
  olderPage: boolean,
  lastId?: string,
): ScrollMode {
  if (olderPage) return machine.next(previous.mode, "history")!;
  const event = below < followDistance ? "nearLatest" : "away";
  const mode = machine.next(previous.mode, event) ?? previous.mode;
  const wasLive = previous.mode !== "opening" && !previous.olderPage;
  if (wasLive && lastId && lastId !== previous.lastId) return machine.next(mode, "arrival") ?? mode;
  return mode;
}

/** Decide before writing scrollTop. Only the list, not browser anchoring, moves rows on reflow. */
export function scrollAction(
  previous: ScrollSnapshot,
  node: Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight" | "clientWidth">,
  event: ScrollEvent,
) {
  const bottom = node.scrollHeight - node.clientHeight;
  const resized = previous.height !== node.clientHeight || previous.width !== node.clientWidth;
  if (event === "scroll" && previous.bottom === bottom && !resized) return "measure";

  // A layout can run before a queued scroll event. Compare with the old bottom,
  // allowing for rounding and the browser clamping the offset after a shrink.
  const clamped = Math.min(previous.top, bottom);
  if (!resized && Math.abs(node.scrollTop - clamped) > 1)
    return !previous.olderPage && previous.bottom - node.scrollTop < followDistance
      ? "latest"
      : "measure";
  return previous.mode === "following" ? "latest" : "anchor";
}
