import { formatDateOnly, parseDateOnly } from "@/lib/format/date";

const dueGroupLabels = ["Overdue", "Today", "Next 7 days", "Later", "No date"] as const;
type DueGroupLabel = (typeof dueGroupLabels)[number];

/**
 * Splits items into due groups, in group order, keeping the given order inside each group.
 * `today` and every due date are date-only strings, such as "2026-12-03".
 */
export function dueGroups<T>(items: readonly T[], due: (item: T) => string | null, today: string) {
  const start = parseDateOnly(today);
  const weekEnd = start
    ? formatDateOnly(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7))
    : today;
  const groups = new Map<DueGroupLabel, T[]>();
  for (const item of items) {
    const date = due(item);
    let label: DueGroupLabel = "Later";
    if (!date) label = "No date";
    else if (date < today) label = "Overdue";
    else if (date === today) label = "Today";
    else if (date <= weekEnd) label = "Next 7 days";
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return dueGroupLabels.flatMap((label) => {
    const rows = groups.get(label);
    return rows ? [{ label, items: rows }] : [];
  });
}
