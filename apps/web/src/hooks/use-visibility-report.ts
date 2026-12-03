import { useEffect, useEffectEvent, type RefObject } from "react";

type VisibilityChange = (id: string, element: Element, visible: boolean) => void;

/**
 * Reports whether the element in `ref`, or the `target` inside it, is in view. Reports `false`
 * when it unmounts or `id` changes. With `threshold: 1`, it counts only when fully in view.
 */
export function useVisibilityReport(
  ref: RefObject<Element | null>,
  id: string,
  onChange: VisibilityChange | undefined,
  options: { threshold?: number; target?: (element: Element) => Element | undefined } = {},
) {
  const { threshold = 0 } = options;
  const targetOf = useEffectEvent((element: Element) =>
    options.target ? options.target(element) : element,
  );
  useEffect(() => {
    const element = ref.current;
    if (!element || !onChange) return;
    const target = targetOf(element);
    if (!target) return;
    const observer = new IntersectionObserver(
      ([entry]) =>
        onChange(id, element, entry.isIntersecting && entry.intersectionRatio >= threshold),
      { threshold },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
      onChange(id, element, false);
    };
  }, [ref, id, onChange, threshold]);
}
