import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { formatDueDate } from "@/lib/format/date";
import { cn } from "cn";

export function DueDate({
  value,
  empty = "No due date",
}: {
  value: string | null;
  empty?: string;
}) {
  const due = value ? formatDueDate(value) : undefined;
  if (!value || !due) return <span className="text-muted-foreground">{empty}</span>;
  const overdue = due.state === "overdue";
  return (
    <ActionTooltip label={overdue ? `Overdue · ${due.full}` : `Due ${due.full}`}>
      <time
        dateTime={value}
        className={cn("whitespace-nowrap tabular-nums", overdue && "font-medium text-destructive")}
      >
        {due.label}
        {overdue && <span className="sr-only">, overdue</span>}
      </time>
    </ActionTooltip>
  );
}
