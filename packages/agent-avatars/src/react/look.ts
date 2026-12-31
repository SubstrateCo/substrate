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

function targetPoint(target: LookTarget, now?: number): { x: number; y: number } | null {
  if (!(target instanceof Element) && !("current" in target)) return target;
  const element = target instanceof Element ? target : target.current;
  if (!element) return null;
  if (now !== undefined) {
    if (now !== cacheNow) {
      cacheNow = now;
      centerCache = new WeakMap();
    }
    const cached = centerCache.get(element);
    if (cached) return cached;
  }
  const rect = element.getBoundingClientRect();
  const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  if (now !== undefined) centerCache.set(element, point);
  return point;
}

export function hasLookTarget(options: LookOptions): boolean {
  return Boolean(options.lookAt || options.followFocus || options.followPointer !== false);
}

export function readLook(
  svg: SVGSVGElement,
  options: LookOptions,
  now?: number,
  out?: { x: number; y: number },
): { x: number; y: number } | null {
  if (!hasLookTarget(options)) return null;

  let target: { x: number; y: number } | null = null;
  let pointerRadius: number | undefined;

  if (options.lookAt) {
    target = targetPoint(options.lookAt, now);
  } else {
    const signals = pageSignals();
    const focus = options.followFocus && signals.focusAt > signals.pointerAt ? signals.focus : null;
    if (focus?.isConnected && !svg.contains(focus)) {
      target = targetPoint(focus, now);
    } else if (options.followPointer !== false && signals.pointer) {
      target = signals.pointer;
      pointerRadius =
        options.followPointer === true ? DEFAULT_POINTER_RADIUS : options.followPointer;
    }
  }
  if (!target) return null;

  const rect = svg.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  if (
    pointerRadius !== undefined &&
    Math.hypot(target.x - cx, target.y - (rect.top + rect.height / 2)) >
      pointerRadius + rect.width / 2
  ) {
    return null;
  }
  const reach = Math.max(rect.width * 2.5, 160);
  const x = Math.tanh((target.x - cx) / reach);
  const y = Math.tanh((target.y - (rect.top + rect.height * 0.45)) / reach);
  return out ? Object.assign(out, { x, y }) : { x, y };
}
