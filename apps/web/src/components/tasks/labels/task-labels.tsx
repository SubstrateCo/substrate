import type { WorkspaceLabel } from "@substrate/contracts/labels";

import { useLayoutEffect, useRef, useState } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { LabelBadge } from "@/components/labels/label-badge";
import { Button } from "@/components/ui/button";
function fittingLabels(
  widths: readonly number[],
  available: number,
  gap: number,
  moreWidth: number,
) {
  const total = widths.reduce((sum, w) => sum + w, 0) + Math.max(0, widths.length - 1) * gap;
  if (total <= available) return widths.length;
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count ? gap : 0) + width;
    if (next + gap + moreWidth > available) break;
    used = next;
    count++;
  }
  return count;
}

export function CompactTaskLabels({
  labels,
  onOpen,
}: {
  labels: readonly WorkspaceLabel[];
  onOpen?: () => void;
}) {
  const container = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [count, setCount] = useState(0);
  useLayoutEffect(() => {
    const element = container.current;
    const sizing = measure.current;
    if (!element || !sizing) return;
    const update = () => {
      const widths = labels.map((_, i) => sizing.children[i]!.getBoundingClientRect().width);
      const moreWidth = sizing.children[labels.length]!.getBoundingClientRect().width;
      const gap = Number.parseFloat(getComputedStyle(sizing).columnGap) || 0;
      setCount(fittingLabels(widths, element.clientWidth, gap, moreWidth));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(sizing);
    return () => observer.disconnect();
  }, [labels]);
  const more = labels.length - count;
  return (
    <span
      ref={container}
      className="relative flex w-full min-w-0 items-center gap-1 overflow-hidden"
    >
      {labels.slice(0, count).map((label) => (
        <span key={label.id} className="shrink-0">
          <LabelBadge label={label} />
        </span>
      ))}
      {more > 0 &&
        (onOpen ? (
          <span className="relative z-10 inline-grid shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={`Show ${more} more labels`}
              onClick={onOpen}
            >
              +{more} more
            </Button>
          </span>
        ) : (
          <Tag>
            <span title={`Open task to see ${more} more labels`}>+{more} more</span>
          </Tag>
        ))}
      <span
        ref={measure}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-1"
      >
        {labels.map((label) => (
          <span key={label.id} className="shrink-0">
            <LabelBadge label={label} />
          </span>
        ))}
        {onOpen ? (
          <Button type="button" variant="ghost" size="xs" tabIndex={-1}>
            +{labels.length} more
          </Button>
        ) : (
          <Tag>+{labels.length} more</Tag>
        )}
      </span>
    </span>
  );
}
