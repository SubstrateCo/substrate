import { useRef, type ReactNode } from "react";

import type { TurnVisibilityChange } from "./use-visible-turn-statuses";
import { useVisibilityReport } from "@/hooks/use-visibility-report";

const lastControl = (element: Element) =>
  [...element.querySelectorAll("button:not(:disabled), input:not(:disabled)")].at(-1);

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
  useVisibilityReport(ref, id, onVisibilityChange, { threshold: 1, target: lastControl });
  return (
    <div ref={ref} data-attention-target={id}>
      {children}
    </div>
  );
}
