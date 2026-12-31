interface PageSignals {
  lastActivity: number;
  pointer: { x: number; y: number } | null;
  pointerAt: number;
  focus: Element | null;
  focusAt: number;
}

const signals: PageSignals = {
  lastActivity: 0,
  pointer: null,
  pointerAt: 0,
  focus: null,
  focusAt: 0,
};
const pointerPos = { x: 0, y: 0 };
const PASSIVE = { passive: true, capture: true } as const;
const ACTIVITY_EVENTS = ["keydown", "wheel", "scroll", "touchstart", "pointerdown"] as const;
let users = 0;

const onActivity = () => {
  signals.lastActivity = performance.now();
};
const onPointerLeave = () => {
  signals.pointer = null;
};
const onPointer = (event: PointerEvent) => {
  pointerPos.x = event.clientX;
  pointerPos.y = event.clientY;
  signals.pointer = pointerPos;
  signals.pointerAt = performance.now();
  signals.lastActivity = signals.pointerAt;
};
const onFocus = (event: FocusEvent) => {
  signals.focus = event.target instanceof Element ? event.target : null;
  signals.focusAt = performance.now();
};

function toggle(on: boolean) {
  const listen = <K extends keyof WindowEventMap>(
    type: K,
    fn: (e: WindowEventMap[K]) => void,
    opts?: AddEventListenerOptions,
  ) => (on ? window.addEventListener(type, fn, opts) : window.removeEventListener(type, fn, opts));
  listen("pointermove", onPointer, PASSIVE);
  if (on) document.documentElement.addEventListener("pointerleave", onPointerLeave);
  else document.documentElement.removeEventListener("pointerleave", onPointerLeave);
  listen("focusin", onFocus, PASSIVE);
  for (const type of ACTIVITY_EVENTS) listen(type, onActivity, PASSIVE);
}

export function acquirePageSignals(): () => void {
  if (++users === 1) {
    signals.lastActivity = performance.now();
    toggle(true);
  }
  return () => {
    if (--users > 0) return;
    Object.assign(signals, { focus: null, pointer: null, pointerAt: 0, focusAt: 0 });
    toggle(false);
  };
}

export const pageSignals = (): Readonly<PageSignals> => signals;
