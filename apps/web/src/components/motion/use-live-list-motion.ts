import { useLayoutEffect, useRef } from "react";

import { easeOut, ghostOf, reducedMotion } from "./motion";
import { Equivalence } from "effect";

const sameKeys = Equivalence.Array(Equivalence.String);
type Place = { node: HTMLElement; top: number; left: number; width: number };
type Snapshot = {
  keys: string[];
  membership: string[];
  places: Map<string, Place>;
  height: number;
};

/** Animate live membership changes, not the initial list or updates to a row's text. */
export function useLiveListMotion(
  keys: readonly string[],
  { resize = false, membership = keys }: { resize?: boolean; membership?: readonly string[] } = {},
) {
  const container = useRef<HTMLUListElement>(null);
  const previous = useRef<Snapshot | null>(null);
  const animations = useRef(new Map<HTMLElement, Animation>());
  const ghosts = useRef(new Set<HTMLElement>());
  const heightAnimation = useRef<Animation | null>(null);
  const focusedKey = useRef<string | null>(null);
  const rowKeys = [...keys];
  const members = membership === keys ? rowKeys : [...membership];

  useLayoutEffect(() => {
    const list = container.current;
    if (!list) return;
    const activeAnimations = animations.current;
    const activeGhosts = ghosts.current;
    const focus = (event: FocusEvent) => {
      if (!(event.target instanceof Node)) return;
      const target = event.target;
      focusedKey.current =
        [...(previous.current?.places ?? [])].find(([, place]) =>
          place.node.contains(target),
        )?.[0] ?? null;
    };
    list.addEventListener("focusin", focus);
    const observer = new ResizeObserver(() => {
      if (previous.current && !heightAnimation.current) previous.current.height = list.offsetHeight;
    });
    observer.observe(list);
    return () => {
      list.removeEventListener("focusin", focus);
      observer.disconnect();
      for (const animation of activeAnimations.values()) animation.cancel();
      heightAnimation.current?.cancel();
      for (const ghost of activeGhosts) ghost.remove();
    };
  }, []);

  useLayoutEffect(() => {
    const list = container.current;
    if (!list) return;
    const before = previous.current;
    const nodes = [...list.children].filter(
      (node): node is HTMLElement => node instanceof HTMLElement && !ghosts.current.has(node),
    );
    const places = new Map<string, Place>();
    nodes.forEach((node, index) => {
      const key = rowKeys[index];
      if (key === undefined) return;
      places.set(key, {
        node,
        top: node.offsetTop,
        left: node.offsetLeft,
        width: node.offsetWidth,
      });
    });
    if (before && sameKeys(before.keys, rowKeys) && sameKeys(before.membership, members)) {
      before.places = places;
      if (!heightAnimation.current) before.height = list.offsetHeight;
      return;
    }
    const oldHeight = heightAnimation.current
      ? list.getBoundingClientRect().height
      : before?.height;
    heightAnimation.current?.cancel();
    heightAnimation.current = null;
    previous.current = { keys: rowKeys, membership: members, places, height: list.offsetHeight };
    if (!before) return;

    const gentle = reducedMotion();
    const easing = easeOut();
    const animate = (
      node: HTMLElement,
      frames: Keyframe[],
      duration: number,
      done?: () => void,
    ) => {
      const animation = node.animate(frames, { duration, easing });
      animations.current.set(node, animation);
      const finish = () => {
        if (animations.current.get(node) === animation) animations.current.delete(node);
        done?.();
      };
      void animation.finished.then(finish, finish);
      return animation;
    };
    for (const [key, place] of before.places) {
      if (places.has(key)) continue;
      animations.current.get(place.node)?.cancel();
      const ghost = ghostOf(place.node);
      if (!ghost) continue;
      ghost.style.top = `${place.top}px`;
      ghost.style.left = `${place.left}px`;
      ghost.style.width = `${place.width}px`;
      ghost.style.margin = "0";
      ghosts.current.add(ghost);
      list.append(ghost);
      animate(ghost, [{ opacity: 1 }, { opacity: 0 }], gentle ? 100 : 125, () => {
        ghosts.current.delete(ghost);
        ghost.remove();
      });
    }
    for (const [key, place] of places) {
      const old = before.places.get(key);
      const style = getComputedStyle(place.node);
      const currentTranslate = style.translate.split(/\s+/)[1];
      const remaining =
        currentTranslate === undefined ? 0 : Number.parseFloat(currentTranslate) || 0;
      const opacity = Number.parseFloat(style.opacity || "1");
      animations.current.get(place.node)?.cancel();
      if (!old) {
        animate(
          place.node,
          gentle
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, translate: "0 4px" },
                { opacity: 1, translate: "0 0" },
              ],
          gentle ? 100 : 150,
        );
      } else if (opacity < 1 || (!gentle && old.top + remaining !== place.top)) {
        const from: Keyframe = { opacity };
        const to: Keyframe = { opacity: 1 };
        if (!gentle) {
          from.translate = `0 ${old.top + remaining - place.top}px`;
          to.translate = "0 0";
        }
        animate(place.node, [from, to], gentle ? 100 : 200);
      }
    }
    const heightChanged = oldHeight !== undefined && oldHeight !== list.offsetHeight;
    if (resize && !gentle && heightChanged) {
      const animation = animate(
        list,
        [{ height: `${oldHeight}px` }, { height: `${list.offsetHeight}px` }],
        200,
      );
      heightAnimation.current = animation;
      const finish = () => {
        if (heightAnimation.current === animation) heightAnimation.current = null;
      };
      void animation.finished.then(finish, finish);
    }
    if (
      focusedKey.current &&
      !places.has(focusedKey.current) &&
      document.activeElement === document.body
    ) {
      list.focus({ preventScroll: true });
    }
  });
  return container;
}
