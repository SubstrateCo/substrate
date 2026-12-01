import type { ReactNode } from "react";

import { WorkStatusTag } from "../work-status-tag";
import { isAccessFailure } from "@/api/access-failure";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { ListBody } from "@/components/feedback/list-body";
import { LoadingState } from "@/components/feedback/loading-state";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { rowStateVariants } from "@/components/layout/row-state";
import { Timestamp } from "@/components/time/timestamp";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import type { WorkStatus } from "@/lib/agent-work/status";
import { listPhase } from "@/lib/resource-state";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";

export type WorkListRow = {
  id: string;
  subject: string;
  status: WorkStatus;
  context: string;
  createdAt: string;
  selected: boolean;
  media?: ReactNode;
};

export type WorkListGroup = {
  label: string;
  listLabel: string;
  icon: LucideIcon;
  rows: WorkListRow[];
};

function WorkRow({
  row,
  icon: Icon,
  onSelect,
}: {
  row: WorkListRow;
  icon: LucideIcon;
  onSelect: (id: string) => void;
}) {
  return (
    <Item asChild className="flex-nowrap items-start">
      <button
        type="button"
        aria-current={row.selected ? "true" : undefined}
        onClick={() => onSelect(row.id)}
        className={cn("text-left", rowStateVariants({ selected: row.selected }))}
      >
        <ItemMedia>
          {row.media ?? <Icon aria-hidden="true" className="size-4 text-muted-foreground" />}
        </ItemMedia>
        <ItemContent className="min-w-0">
          <span className="font-medium wrap-anywhere">{row.subject}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <WorkStatusTag status={row.status} />
            <Timestamp value={row.createdAt} className="shrink-0 text-xs text-muted-foreground" />
          </span>
          {row.context && (
            <span className="truncate text-xs text-muted-foreground">{row.context}</span>
          )}
        </ItemContent>
      </button>
    </Item>
  );
}

export function WorkList({
  groups,
  loading,
  error,
  onRetry,
  onSelect,
  empty,
}: {
  groups: WorkListGroup[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  empty: ReactNode;
}) {
  return (
    <ListBody
      phase={listPhase({ items: groups.flatMap((group) => group.rows), loading, error })}
      loading={<LoadingState label="Loading work" variant="compact" />}
      error={
        isAccessFailure(error) ? (
          <ContentNotice
            title="This work is unavailable"
            description="You may no longer have access to it."
          />
        ) : (
          <ErrorState title="Couldn’t load work" onRetry={onRetry} />
        )
      }
      stale={<StaleNotice title="Couldn’t refresh work" onRetry={onRetry} />}
      empty={empty}
    >
      {() => (
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          {groups
            .filter((group) => group.rows.length)
            .map((group) => (
              <section
                key={group.label}
                aria-label={group.label}
                className="grid min-w-0 grid-cols-1 gap-2"
              >
                <Heading level={2} variant="label" className="flex items-center gap-2 px-3">
                  {group.label}
                  <span className="font-normal tabular-nums">{group.rows.length}</span>
                </Heading>
                <ul aria-label={group.listLabel} className="grid min-w-0 grid-cols-1 gap-1">
                  {group.rows.map((row) => (
                    <li key={row.id} className="grid min-w-0">
                      <WorkRow row={row} icon={group.icon} onSelect={onSelect} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
    </ListBody>
  );
}
