import { pageSignals } from "../runtime/page-signals.ts";

/** An element, a ref to one, or a point in viewport pixels. */
export type LookTarget = Element | { current: Element | null } | { x: number; y: number };

export interface LookOptions {
  lookAt: LookTarget | null;
  followPointer: boolean | number;
  followFocus: boolean;
}

const DEFAULT_POINTER_RADIUS = 240;

let cacheNow = Number.NaN;
let centerCache = new WeakMap<Element, { x: number; y: number }>();

function center(element: Element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function cachedCenter(element: Element, now?: number) {
  if (now === undefined) return center(element);
  if (now !== cacheNow) {
    cacheNow = now;
    centerCache = new WeakMap();
  }
  let point = centerCache.get(element);
  if (!point) {
    point = center(element);
    centerCache.set(element, point);
  }
  return point;
}

function pointOf(target: LookTarget, now?: number): { x: number; y: number } | null {
  if (target instanceof Element) return cachedCenter(target, now);
  if ("current" in target) return target.current ? cachedCenter(target.current, now) : null;
  return target;
}

function focusWins(
  svg: SVGSVGElement,
  focus: Element,
  signals: ReturnType<typeof pageSignals>,
): boolean {
  return focus.isConnected && !svg.contains(focus) && signals.focusAt > signals.pointerAt;
}

export function readLook(
  svg: SVGSVGElement,
  options: LookOptions,
  now?: number,
  out?: { x: number; y: number },
): { x: number; y: number } | null {
  if (!options.lookAt && !options.followFocus && options.followPointer === false) return null;

  let target: { x: number; y: number } | null = null;
  let rect: DOMRect | undefined;

  if (options.lookAt) {
    target = pointOf(options.lookAt, now);
    if (!target) return null;
  } else {
    const signals = pageSignals();
    const focus = signals.focus;
    if (options.followFocus && focus && focusWins(svg, focus, signals)) {
      target = cachedCenter(focus, now);
    } else if (options.followPointer !== false && signals.pointer) {
      rect = svg.getBoundingClientRect();
      const radius = options.followPointer === true ? DEFAULT_POINTER_RADIUS : options.followPointer;
      const dx = signals.pointer.x - (rect.left + rect.width / 2);
      const dy = signals.pointer.y - (rect.top + rect.height / 2);
      if (Math.hypot(dx, dy) > radius + rect.width / 2) return null;
      target = signals.pointer;
    } else {
      return null;
    }
  }

  rect ??= svg.getBoundingClientRect();
  const reach = Math.max(rect.width * 2.5, 160);
  const x = Math.tanh((target.x - (rect.left + rect.width / 2)) / reach);
  const y = Math.tanh((target.y - (rect.top + rect.height * 0.45)) / reach);
  if (out) {
    out.x = x;
    out.y = y;
    return out;
  }
  return { x, y };
}
