import type { CalendarView } from "@substrate/contracts/calendar";
import type { CalendarGroup } from "@substrate/contracts/calendar/view/groups";
import { calendarSyncHint } from "@substrate/contracts/calendar/view/labels";

import { useId } from "react";

import { CalendarColorDot } from "../calendar-color";
import { ProviderIcon } from "../provider-icon";
import { PageSidebarGroupTitle } from "@/components/layout/page-layout";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "cn";
import { Pause, RefreshCw, TriangleAlert, Unlink } from "lucide-react";

const hintIcons = {
  disconnected: Unlink,
  paused: Pause,
  syncing: RefreshCw,
  problem: TriangleAlert,
};

/**
 * A sync state beside a calendar's name, shown only when it is not simply up to date. It is an
 * icon so long names keep their room; the words are its native tooltip and screen reader text.
 */
function CalendarSyncHint({ id, calendar }: { id: string; calendar: CalendarView }) {
  const hint = calendarSyncHint(calendar);
  if (!hint) return null;
  const Icon = hintIcons[hint.kind];
  return (
    <span
      id={id}
      title={hint.label}
      className={cn(
        "flex shrink-0 text-muted-foreground",
        hint.kind === "problem" && "text-warning",
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      <span className="sr-only">{hint.label}</span>
    </span>
  );
}

export function CalendarFilter({
  groups,
  hidden,
  onToggle,
}: {
  groups: readonly CalendarGroup[];
  hidden: ReadonlySet<string>;
  onToggle: (calendarEntityId: string, visible: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-5">
      {groups.map((group, groupIndex) => (
        <section
          key={group.key}
          aria-labelledby={`${id}-${groupIndex}`}
          className="flex flex-col gap-0.5"
        >
          <PageSidebarGroupTitle id={`${id}-${groupIndex}`}>
            {group.provider ? (
              <ProviderIcon provider={group.provider} />
            ) : (
              <Unlink aria-hidden="true" className="size-4 shrink-0" />
            )}
            <span className="min-w-0 truncate" title={group.label}>
              {group.label}
            </span>
          </PageSidebarGroupTitle>
          <ul className="flex flex-col gap-0.5">
            {group.calendars.map((calendar) => {
              const checkboxId = `${id}-${calendar.entityId}`;
              const hintId = `${checkboxId}-sync`;
              return (
                <li key={calendar.entityId}>
                  <Label variant="row" htmlFor={checkboxId} className="min-h-11 md:min-h-0">
                    {/* The name stays the calendar's; its sync state is a description. */}
                    <Checkbox
                      id={checkboxId}
                      aria-label={calendar.name}
                      aria-describedby={calendarSyncHint(calendar) ? hintId : undefined}
                      checked={!hidden.has(calendar.entityId)}
                      onCheckedChange={(checked) => onToggle(calendar.entityId, checked === true)}
                    />
                    <CalendarColorDot color={calendar.color} />
                    <span className="min-w-0 flex-1 truncate" title={calendar.name}>
                      {calendar.name}
                    </span>
                    <CalendarSyncHint id={hintId} calendar={calendar} />
                  </Label>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
