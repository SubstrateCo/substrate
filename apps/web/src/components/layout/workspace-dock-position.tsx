import { useCallback, useState, type ReactNode } from "react";

import { DockBottom, DockObstacle } from "./workspace-dock-context";

/** Keep workspace controls above composers without observing the page's content mutations. */
export function WorkspaceDockPosition({ children }: { children: ReactNode }) {
  const [obstacles] = useState(() => new Set<HTMLElement>());
  const [bottom, setBottom] = useState(16);
  const register = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const measure = () =>
        setBottom(
          Math.max(
            16,
            ...[...obstacles].map((obstacle) => obstacle.getBoundingClientRect().height + 12),
          ),
        );
      obstacles.add(element);
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      measure();
      return () => {
        observer.disconnect();
        obstacles.delete(element);
        measure();
      };
    },
    [obstacles],
  );
  return (
    <DockObstacle value={register}>
      <DockBottom value={bottom}>{children}</DockBottom>
    </DockObstacle>
  );
}
