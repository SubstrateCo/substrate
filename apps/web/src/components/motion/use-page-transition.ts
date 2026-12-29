import { useLayoutEffect, useRef } from "react";

import { easeOut, reducedMotion } from "./motion";

export type PageTransition = {
  step: number;
  direction: -1 | 1;
  animated: boolean;
  active: boolean;
};

/** Retarget deliberate paging from its current pose; keyboard paging stays immediate. */
export function usePageTransition<T extends HTMLElement>({
  step,
  direction,
  animated,
  active,
}: PageTransition) {
  const ref = useRef<T>(null);
  const previous = useRef(step);
  const animation = useRef<Animation | null>(null);

  useLayoutEffect(
    () => () => {
      animation.current?.cancel();
    },
    [],
  );

  useLayoutEffect(() => {
    const changed = previous.current !== step;
    previous.current = step;
    if (!changed && active) return;

    const node = ref.current;
    const running = animation.current;
    const pose = node && running?.playState === "running" ? getComputedStyle(node) : undefined;
    // CSSStyleDeclaration is live, so capture the pose before cancelling its animation.
    const opacity = pose?.opacity ?? 0;
    const transform = pose?.transform ?? `translateX(${direction * 8}px)`;
    running?.cancel();
    animation.current = null;
    if (!node || !active || !changed) return;
    if (!animated) return;

    const reduce = reducedMotion();
    const frames: Keyframe[] = reduce
      ? [{ opacity }, { opacity: 1 }]
      : [
          { opacity, transform },
          { opacity: 1, transform: "translateX(0px)" },
        ];
    const next = node.animate(frames, { duration: reduce ? 100 : 180, easing: easeOut() });
    animation.current = next;
    next.onfinish = () => {
      if (animation.current === next) animation.current = null;
    };
  }, [step, direction, animated, active]);

  return ref;
}
