import type { ProjectLabel } from "@substrate/contracts/tasks/labels";

import type { CSSProperties } from "react";

import { Tag } from "@/components/feedback/badges/tag";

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

export function TaskLabels({
  labels,
  labelIds = [],
}: {
  labels: readonly ProjectLabel[];
  labelIds?: readonly string[];
}) {
  const selected = labels.filter((label) => labelIds.includes(label.id));
  if (!selected.length) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {selected.map((label) => (
        <TaskLabel key={label.id} label={label} />
      ))}
    </span>
  );
}
