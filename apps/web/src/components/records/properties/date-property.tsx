import type { ReactNode } from "react";

import { RecordDatePicker } from "./date-picker";
import { NotSet } from "@/components/layout/record-section";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import { formatDueDate } from "@/lib/format/date";
import { CalendarDays, ChevronDown } from "lucide-react";

export function DateProperty({
  label,
  value,
  onChange,
  highlightOverdue = false,
}: {
  label: string;
  value: string | null;
  onChange?: (value: string | null) => void;
  highlightOverdue?: boolean;
}) {
  const date = value ? formatDueDate(value) : undefined;
  let text = date?.label ?? "Not set";
  if (highlightOverdue && date?.state === "overdue") text += ", overdue";
  let dateValue: ReactNode;
  if (value && date) {
    dateValue = highlightOverdue ? <DueDate value={value} /> : <span>{date.label}</span>;
  } else {
    dateValue = <NotSet />;
  }
  const content = (
    <span className="flex items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center">
        <CalendarDays aria-hidden="true" className="size-3.5 text-muted-foreground" />
      </span>
      {dateValue}
    </span>
  );
  if (!onChange) return content;
  return (
    <span className="-ml-2.5 inline-grid max-w-full min-w-0 shrink-0 grid-cols-1">
      <RecordDatePicker value={value} onChange={onChange}>
        <Button type="button" variant="property" size="sm" aria-label={`${label}: ${text}`}>
          {content}
          <ChevronDown
            aria-hidden="true"
            className="text-muted-foreground opacity-0 group-hover/button:opacity-100 group-focus-visible/button:opacity-100"
          />
        </Button>
      </RecordDatePicker>
    </span>
  );
}
