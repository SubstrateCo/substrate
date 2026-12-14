import { useLayoutEffect, useRef } from "react";

import { easeOut, ghostOf, reducedMotion } from "./motion";

/** Fade live presence, not initial content or updates within an existing control. */
export function useLivePresenceMotion() {
  const ref = useRef<HTMLButtonElement>(null);
  const initialized = useRef(false);
  const previous = useRef<{
    node: HTMLElement;
    parent: HTMLElement;
    next: ChildNode | null;
  } | null>(null);
  const animation = useRef<Animation | null>(null);
  const ghost = useRef<HTMLElement | null>(null);

  useLayoutEffect(
    () => () => {
      animation.current?.cancel();
      ghost.current?.remove();
    },
    [],
  );

  useLayoutEffect(() => {
    const node = ref.current;
    const before = previous.current;
    previous.current = node?.parentElement
      ? { node, parent: node.parentElement, next: node.nextSibling }
      : null;
    if (!initialized.current) {
      initialized.current = true;
      return;
    }
    if (node === before?.node || (!node && !before)) return;

    const opacity = ghost.current ? Number.parseFloat(getComputedStyle(ghost.current).opacity) : 0;
    animation.current?.cancel();
    ghost.current?.remove();
    ghost.current = null;
    let target: HTMLElement | null = node;
    if (!node && before) {
      target = ghostOf(before.node);
      if (!target) return;
      // Keep the outgoing control's space until its short, inert fade ends.
      target.style.position = "";
      before.parent.insertBefore(
        target,
        before.next?.parentNode === before.parent ? before.next : null,
      );
      ghost.current = target;
    }
    if (!target) return;
    const exiting = !node;
    const current = target.animate(
      exiting ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: opacity || 0 }, { opacity: 1 }],
      { duration: exiting || reducedMotion() ? 100 : 150, easing: easeOut() },
    );
    animation.current = current;
    const finish = () => {
      if (animation.current !== current) return;
      animation.current = null;
      ghost.current?.remove();
      ghost.current = null;
    };
    void current.finished.then(finish, finish);
  });

  return ref;
}
