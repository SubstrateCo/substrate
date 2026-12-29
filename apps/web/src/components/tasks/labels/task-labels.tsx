import type { ProjectLabel } from "@substrate/contracts/tasks/labels";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { NotSet } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Check, Plus } from "lucide-react";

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

export function TaskLabel({ label }: { label: Pick<ProjectLabel, "name" | "color"> }) {
  const style: CSSProperties & { "--label-color": string } = { "--label-color": label.color };
  return (
    <Tag
      icon={
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full bg-(--label-color)"
          style={style}
        />
      }
    >
      <span className="max-w-32 truncate" title={label.name}>
        {label.name}
      </span>
    </Tag>
  );
}

function TaskLabels({
  labels,
  labelIds,
}: {
  labels: readonly ProjectLabel[];
  labelIds: ReadonlySet<string>;
}) {
  const selected = labels.filter((label) => labelIds.has(label.id));
  if (!selected.length) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {selected.map((label) => (
        <TaskLabel key={label.id} label={label} />
      ))}
    </span>
  );
}

export function TaskLabelPicker({
  labels,
  value = [],
  onChange,
  disabled,
}: {
  labels: readonly ProjectLabel[];
  value?: readonly string[];
  onChange?: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const labelIds = new Set(value);
  if (!onChange)
    return value.length ? <TaskLabels labels={labels} labelIds={labelIds} /> : <NotSet />;
  return (
    <DropdownMenu>
      <span className="-ml-2.5 inline-grid max-w-full min-w-0 grid-cols-1">
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="property" disabled={disabled} aria-label="Edit labels">
            {value.length ? (
              <TaskLabels labels={labels} labelIds={labelIds} />
            ) : (
              <>
                <Plus aria-hidden="true" />
                Add labels
              </>
            )}
          </Button>
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>
          {labels.length ? "Project labels" : "Create labels in project settings"}
        </DropdownMenuLabel>
        {labels.map((label) => {
          const checked = labelIds.has(label.id);
          return (
            <DropdownMenuItem
              key={label.id}
              role="menuitemcheckbox"
              aria-checked={checked}
              onSelect={(event) => {
                event.preventDefault();
                onChange(checked ? value.filter((id) => id !== label.id) : [...value, label.id]);
              }}
            >
              <TaskLabel label={label} />
              {checked && <Check aria-hidden="true" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function CompactTaskLabels({
  labels,
  onOpen,
}: {
  labels: readonly ProjectLabel[];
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
          <TaskLabel label={label} />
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
            <TaskLabel label={label} />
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
