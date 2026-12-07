import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { WorkStatusTag } from "../work-ui";
import { isAccessFailure } from "@/api/access-failure";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { rowStateVariants } from "@/components/layout/row-state";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import type { WorkStatus } from "@/lib/agent-work/status";
import type { RecordLink } from "@/lib/navigation/record-links";
import { listPhase } from "@/lib/resource-state";
import { ArrowUpRight, ChevronRight, type LucideIcon } from "lucide-react";

export type WorkListRow = {
  id: string;
  subject: string;
  status: WorkStatus;
  context: string;
  /** Who the row is from, before the context: their name, which truncates first, and a tag. */
  byline?: { name: string; tag: ReactNode };
  createdAt: string;
  selected: boolean;
  media?: ReactNode;
  summary?: string;
  result?: { label: string; link: RecordLink };
  actions?: ReactNode;
};

export type WorkListGroup = {
  label: string;
  listLabel: string;
  icon: LucideIcon;
  rows: WorkListRow[];
  footer?: ReactNode;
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
    <Item asChild className="items-start">
      <div className={`relative ${rowStateVariants({ selected: row.selected })}`}>
        <ItemMedia>
          {row.media ?? <Icon aria-hidden="true" className="size-4 text-muted-foreground" />}
        </ItemMedia>
        <ItemContent className="min-w-0">
          <Pressable
            focus="stretched"
            aria-current={row.selected ? "true" : undefined}
            onClick={() => onSelect(row.id)}
            className="text-left font-medium wrap-anywhere"
          >
            {row.subject}
          </Pressable>
          {row.summary && (
            <span className="line-clamp-2 text-sm text-muted-foreground">{row.summary}</span>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {(row.byline || row.context) && (
              <span className="flex max-w-full min-w-0 items-center gap-1.5">
                {row.byline && (
                  <>
                    <span
                      className="max-w-1/2 min-w-0 truncate font-medium text-foreground"
                      title={row.byline.name}
                    >
                      {row.byline.name}
                    </span>
                    <span className="shrink-0">{row.byline.tag}</span>
                  </>
                )}
                {row.context && (
                  <span className="min-w-0 truncate" title={row.context}>
                    {row.context}
                  </span>
                )}
              </span>
            )}
            <Timestamp value={row.createdAt} className="shrink-0" />
            {row.result && (
              <Link
                {...row.result.link}
                className="relative z-10 flex items-center gap-1 text-primary hover:underline"
              >
                {row.result.label}
                <ArrowUpRight aria-hidden className="size-3.5" />
              </Link>
            )}
          </div>
        </ItemContent>
        <ItemActions className="shrink-0 flex-col items-end max-sm:ml-6 max-sm:basis-full max-sm:flex-row max-sm:flex-wrap max-sm:items-center">
          <WorkStatusTag status={row.status} />
          {row.actions && (
            <div className="relative z-10 flex items-center gap-2">{row.actions}</div>
          )}
        </ItemActions>
      </div>
    </Item>
  );
}

function WorkListSection({
  group,
  collapsible,
  onSelect,
}: {
  group: WorkListGroup;
  collapsible: boolean;
  onSelect: (id: string) => void;
}) {
  const label = (
    <>
      {group.label}
      <span className="font-normal tabular-nums">{group.rows.length}</span>
    </>
  );
  const content = (
    <>
      <ul aria-label={group.listLabel} className="grid min-w-0 grid-cols-1 gap-1">
        {group.rows.map((row) => (
          <li key={row.id} className="grid min-w-0">
            <WorkRow row={row} icon={group.icon} onSelect={onSelect} />
          </li>
        ))}
      </ul>
      {group.footer && <div className="mt-4">{group.footer}</div>}
    </>
  );
  return (
    <section aria-label={group.label} className="grid min-w-0 grid-cols-1 gap-2">
      {collapsible ? (
        <Collapsible defaultOpen className="group/work-section grid min-w-0 grid-cols-1">
          <Heading level={2} variant="label">
            <CollapsibleTrigger asChild>
              <Button variant="disclosure" size="sm" className="w-full justify-start">
                <ChevronRight
                  aria-hidden
                  className="group-data-[state=open]/work-section:rotate-90"
                />
                {label}
              </Button>
            </CollapsibleTrigger>
          </Heading>
          <CollapsibleContent className="mt-2">{content}</CollapsibleContent>
        </Collapsible>
      ) : (
        <>
          <Heading level={2} variant="label" className="flex items-center gap-2 px-3">
            {label}
          </Heading>
          {content}
        </>
      )}
    </section>
  );
}

export function WorkList({
  groups,
  loading,
  error,
  onRetry,
  onSelect,
  empty,
  collapsible = false,
}: {
  groups: WorkListGroup[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  empty: ReactNode;
  collapsible?: boolean;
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
      empty={empty}
    >
      {() => (
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          {groups
            .filter((group) => group.rows.length)
            .map((group) => (
              <WorkListSection
                key={group.label}
                group={group}
                collapsible={collapsible}
                onSelect={onSelect}
              />
            ))}
        </div>
      )}
    </ListBody>
  );
}
