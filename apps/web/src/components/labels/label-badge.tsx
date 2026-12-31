import type { WorkspaceLabel } from "@substrate/contracts/labels";

import type { CSSProperties } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { NotSet } from "@/components/layout/record-section";

type BadgeLabel = Omit<WorkspaceLabel, "color"> & {
  color: WorkspaceLabel["color"] | `var(--${string})`;
};

export function LabelBadge({ label }: { label: Pick<BadgeLabel, "name" | "color"> }) {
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

export function LabelBadges({
  labels,
  value,
}: {
  labels: readonly BadgeLabel[];
  value: readonly string[];
}) {
  const labelIds = new Set(value);
  const selected = labels.filter((label) => labelIds.has(label.id));
  if (!selected.length) return <NotSet />;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {selected.map((label) => (
        <LabelBadge key={label.id} label={label} />
      ))}
    </span>
  );
}
