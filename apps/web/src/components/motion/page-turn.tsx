import { useLayoutEffect, useRef, type ReactNode } from "react";

import { easeOut, reducedMotion } from "./motion";

/** A small page turn for deliberate paging, never a rotation of the action controls. */
export function PageTurn({
  active,
  turn,
  direction,
  children,
}: {
  active: boolean;
  turn: number;
  direction: -1 | 1;
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = content.current;
    if (!node || !active || !turn) return;
    if (reducedMotion()) return;
    const origin = direction === 1 ? "left center" : "right center";
    const animation = node.animate(
      [
        {
          opacity: 0,
          transform: `perspective(800px) translateX(${direction * 8}px) rotateY(${direction * -12}deg)`,
          transformOrigin: origin,
        },
        {
          opacity: 1,
          transform: "perspective(800px) translateX(0px) rotateY(0deg)",
          transformOrigin: origin,
        },
      ],
      { duration: 180, easing: easeOut() },
    );
    return () => animation.cancel();
  }, [active, turn, direction]);
  return (
    <div ref={content} className={active ? "relative flow-root" : "hidden"} inert={!active}>
      {children}
    </div>
  );
}
