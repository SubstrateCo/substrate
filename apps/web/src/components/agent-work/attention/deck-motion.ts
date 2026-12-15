import { useLayoutEffect, useRef } from "react";

import { easeOut, reducedMotion } from "@/components/motion/motion";

export function useDecisionFade(active: boolean) {
  const content = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!active || !content.current) return;
    const animation = content.current.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: reducedMotion() ? 80 : 150,
      easing: easeOut(),
    });
    return () => animation.cancel();
  }, [active]);
  return content;
}

/** Only surviving rail rows move; new agents and decision counts never animate. */
export function useAgentRailMotion(ids: readonly string[]) {
  const rail = useRef<HTMLUListElement>(null);
  const previous = useRef({ signature: "", tops: new Map<string, number>() });
  const animations = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    const running = animations.current;
    return () => {
      for (const animation of running.values()) animation.cancel();
    };
  }, []);
  useLayoutEffect(() => {
    const list = rail.current;
    if (!list) return;
    const signature = JSON.stringify(ids);
    if (signature === previous.current.signature) return;
    const before = previous.current.tops;
    const tops = new Map<string, number>();
    const gentle = reducedMotion();
    const running = animations.current;
    const nodes = [...list.children];
    for (const [node, animation] of running) {
      if (!nodes.includes(node)) {
        animation.cancel();
        running.delete(node);
      }
    }
    nodes.forEach((node, index) => {
      if (!(node instanceof HTMLElement)) return;
      const id = ids[index]!;
      const top = node.offsetTop;
      tops.set(id, top);
      const old = before.get(id);
      const remaining = Number.parseFloat(getComputedStyle(node).translate.split(/\s+/)[1]) || 0;
      running.get(node)?.cancel();
      running.delete(node);
      if (gentle || old === undefined || old + remaining === top) return;
      const animation = node.animate(
        [{ translate: `0 ${old + remaining - top}px` }, { translate: "0 0" }],
        { duration: 150, easing: easeOut() },
      );
      running.set(node, animation);
      const finish = () => {
        if (running.get(node) === animation) running.delete(node);
      };
      void animation.finished.then(finish, finish);
    });
    previous.current = { signature, tops };
  });
  return rail;
}
