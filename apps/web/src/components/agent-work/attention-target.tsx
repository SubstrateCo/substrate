import { useEffect, useRef, type ReactNode } from "react";

import type { TurnVisibilityChange } from "./use-visible-turn-statuses";

export function AttentionTarget({
  id,
  onVisibilityChange,
  children,
}: {
  id: string;
  onVisibilityChange: TurnVisibilityChange;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const controls = element.querySelectorAll("button:not(:disabled), input:not(:disabled)");
    const target = [...controls].at(-1);
    if (!target) return;
    const observer = new IntersectionObserver(
      ([entry]) =>
        onVisibilityChange(id, element, entry.isIntersecting && entry.intersectionRatio === 1),
      { threshold: 1 },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
      onVisibilityChange(id, element, false);
    };
  }, [id, onVisibilityChange]);
  return (
    <div ref={ref} data-attention-target={id}>
      {children}
    </div>
  );
}
