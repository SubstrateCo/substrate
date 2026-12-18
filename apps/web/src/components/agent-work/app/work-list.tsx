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
import { Heading } from "@/components/ui/heading";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import type { WorkStatus } from "@/lib/agent-work/status";
import type { RecordLink } from "@/lib/navigation/record-links";
import { listPhase } from "@/lib/resource-state";
import { ArrowUpRight, type LucideIcon } from "lucide-react";

export type WorkListRow = {
  id: string;
  subject: string;
  status: WorkStatus;
  context: string;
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
};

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
      phase={listPhase({ items: groups.filter((group) => group.rows.length), loading, error })}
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
      {(visible) => (
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          {visible.map(({ label, listLabel, rows, icon: Icon }) => (
            <section key={label} aria-label={label} className="grid min-w-0 grid-cols-1 gap-2">
              <div className="px-3">
                <Heading level={2} variant="label">
                  <span className="flex items-center gap-2">
                    {label}
                    <span className="font-normal tabular-nums">{rows.length}</span>
                  </span>
                </Heading>
              </div>
              <ul aria-label={listLabel} className="grid min-w-0 grid-cols-1 gap-1">
                {rows.map((row) => (
                  <li key={row.id} className="grid min-w-0">
                    <Item asChild alignment="start">
                      <div
                        className={`relative min-w-0 ${rowStateVariants({ selected: row.selected })}`}
                      >
                        <ItemMedia>
                          {row.media ?? (
                            <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                          )}
                        </ItemMedia>
                        <ItemContent>
                          <Pressable
                            focus="stretched"
                            aria-current={row.selected ? "true" : undefined}
                            onClick={() => onSelect(row.id)}
                          >
                            <span className="block text-left font-medium wrap-anywhere">
                              {row.subject}
                            </span>
                          </Pressable>
                          {row.summary && (
                            <span className="line-clamp-2 text-sm text-muted-foreground">
                              {row.summary}
                            </span>
                          )}
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                            {row.byline && (
                              <span
                                data-slot="byline"
                                className="flex max-w-full min-w-0 items-center gap-1.5"
                              >
                                <span
                                  className="min-w-0 truncate font-medium text-foreground"
                                  title={row.byline.name}
                                >
                                  {row.byline.name}
                                </span>
                                <span className="shrink-0">{row.byline.tag}</span>
                              </span>
                            )}
                            {row.context && (
                              <span className="max-w-full min-w-0 truncate" title={row.context}>
                                {row.context}
                              </span>
                            )}
                            <Timestamp
                              value={row.createdAt}
                              className="shrink-0 whitespace-nowrap"
                            />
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
                        <div className="shrink-0 max-sm:ml-6 max-sm:shrink max-sm:basis-full">
                          <ItemActions>
                            <div className="flex flex-col items-end gap-2 max-sm:flex-row max-sm:flex-wrap max-sm:items-center">
                              <WorkStatusTag status={row.status} />
                              {row.actions && (
                                <div className="relative z-10 flex items-center gap-2">
                                  {row.actions}
                                </div>
                              )}
                            </div>
                          </ItemActions>
                        </div>
                      </div>
                    </Item>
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
