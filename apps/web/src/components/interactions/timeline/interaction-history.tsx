import type { InteractionKind } from "@substrate/contracts/context/interactions";
import type { CrmTimelineMode } from "@substrate/contracts/crm/input";

import { useQuery } from "@tanstack/react-query";

import { Fragment, useState, type ReactNode } from "react";

import { InteractionChangeDialog, type InteractionChange } from "../editor/interaction-dialogs";
import {
  interactionScopeMode,
  interactionScopeValue,
  type InteractionScopeFieldId,
} from "../filters/interaction-filters";
import { RecordOverlayLink } from "../interaction-link";
import { interactionTypes } from "../interaction-types";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { FilterBar, type FilterField } from "@/components/filters";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { CrmResourceBoundary } from "@/components/records/record-resource-state";
import { Pager, useCursorPages } from "@/components/table";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { interactionsOptions } from "@/queries/context/interactions";
import { crmTimelineOptions } from "@/queries/crm/options";
import { keepPageWhileTurning } from "@/queries/pagination/page-turn";
import { MessageSquare, Pencil, Plus, Trash2, Users } from "lucide-react";

function InteractionRow({
  kind,
  occurredAt,
  summary,
  details = [],
  actions,
  source,
}: {
  kind: InteractionKind;
  occurredAt: string;
  summary: ReactNode;
  details?: ReactNode[];
  actions?: ReactNode;
  source?: ReactNode;
}) {
  const { label, icon: Icon } = interactionTypes[kind];
  // What happened leads; the kind, time and people follow on one quiet line.
  return (
    <Item asChild size="xs" className="group/row items-start">
      <li>
        <ItemMedia>
          <span className="flex size-6 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Icon aria-hidden="true" className="size-3.5" />
          </span>
        </ItemMedia>
        <ItemContent className="min-w-0">
          <div className="mb-0.5 line-clamp-3 text-sm wrap-anywhere whitespace-pre-wrap">
            {summary}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span>{label}</span>
            <span aria-hidden>·</span>
            <Timestamp value={occurredAt} format="datetime" />
            {details.map((detail, index) => (
              <Fragment key={index}>
                <span aria-hidden>·</span>
                {detail}
              </Fragment>
            ))}
          </div>
          {source}
        </ItemContent>
        {actions && <ItemActions className="-my-1 self-start">{actions}</ItemActions>}
      </li>
    </Item>
  );
}

export function InteractionHistory({
  contactEntityId,
  canEdit,
  onCreate,
}: {
  contactEntityId: string;
  canEdit: boolean;
  onCreate?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery({
    ...interactionsOptions(organizationId, contactEntityId),
    retryOnMount: false,
  });
  const state = resourceState(query);
  const apps = useOrganizationApps();
  const sources = useInteractionSources(organizationId, state.data ?? [], apps.enabled("calendar"));
  const selected = useStateDialog<InteractionChange>();
  const change = selected.value?.action === "edit" && !canEdit ? undefined : selected.value;
  const [expanded, setExpanded] = useState(false);
  return (
    <PanelSection
      id="interactions"
      empty={state.data?.length === 0}
      add={
        onCreate && (
          <PanelAddAction
            label="New interaction"
            icon={<MessageSquare aria-hidden="true" />}
            onClick={onCreate}
          />
        )
      }
      overlay={
        change && (
          <InteractionChangeDialog
            change={change}
            onClose={selected.close}
            onRestoreFocus={selected.restoreFocus}
          />
        )
      }
      aria-label="Interaction history"
      title="Interaction history"
      count={state.data?.length || undefined}
      actions={
        onCreate && (
          <RecordSectionAction label="New interaction" onClick={onCreate}>
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        )
      }
    >
      <CrmResourceBoundary
        compact
        noun="interactions"
        state={state}
        onRetry={() => void query.refetch()}
      >
        {(interactions) =>
          interactions.length === 0 ? (
            <ContentNotice variant="inline" title="No interactions recorded" />
          ) : (
            <>
              <ol className={recordRows}>
                {newest(interactions, expanded).map((interaction) => (
                  <InteractionRow
                    key={interaction.entityId}
                    kind={interaction.kind}
                    occurredAt={interaction.occurredAt}
                    summary={
                      <RecordOverlayLink
                        entityId={interaction.entityId}
                        className="underline-offset-4 hover:underline"
                        aria-label={`Open interaction: ${interaction.summary}`}
                      >
                        {interaction.summary}
                      </RecordOverlayLink>
                    }
                    source={
                      <MeetingSourceLink
                        source={sources[interaction.entityId]}
                        className="max-w-full"
                      />
                    }
                    actions={
                      (canEdit || interaction.canDelete) && (
                        <RowActions label="Interaction actions">
                          {canEdit && (
                            <RowAction
                              label="Edit interaction"
                              onClick={() => selected.open({ ...interaction, action: "edit" })}
                            >
                              <Pencil aria-hidden />
                            </RowAction>
                          )}
                          {interaction.canDelete && (
                            <RowAction
                              label="Delete interaction"
                              destructive
                              onClick={() => selected.open({ ...interaction, action: "delete" })}
                            >
                              <Trash2 aria-hidden />
                            </RowAction>
                          )}
                        </RowActions>
                      )
                    }
                  />
                ))}
              </ol>
              <ShowMore
                total={interactions.length}
                expanded={expanded}
                onExpandedChange={setExpanded}
              />
            </>
          )
        }
      </CrmResourceBoundary>
    </PanelSection>
  );
}

/** Rows a panel shows before "Show more": enough for the latest touches without a long scroll. */
const shownRows = 5;

function newest<T>(rows: T[], expanded: boolean) {
  return expanded ? rows : rows.slice(0, shownRows);
}

function ShowMore({
  total,
  expanded,
  onExpandedChange,
}: {
  total: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  if (total <= shownRows) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="disclosure"
      className="-ml-2 justify-self-start"
      aria-expanded={expanded}
      onClick={() => onExpandedChange(!expanded)}
    >
      {expanded ? "Show less" : `Show ${total - shownRows} more`}
    </Button>
  );
}

const interactionScopeFields: FilterField<InteractionScopeFieldId>[] = [
  {
    id: "scope",
    label: "Scope",
    icon: Users,
    kind: "option",
    required: true,
    options: [
      { value: "linked", label: "Explicitly linked" },
      { value: "participants", label: "Related contacts" },
    ],
  },
];

export function InteractionRollup({
  entityId,
  initialMode,
}: {
  entityId: string;
  initialMode: CrmTimelineMode;
}) {
  const { organizationId } = useWorkspaceScope();
  const [mode, setMode] = useState(initialMode);
  const pages = useCursorPages<{ beforeOccurredAt: string; beforeEntityId: string }>();
  const options = crmTimelineOptions(organizationId, entityId, mode, pages.cursor ?? null);
  const query = useQuery({
    ...options,
    placeholderData: keepPageWhileTurning(options.queryKey),
    retryOnMount: false,
  });
  const state = resourceState(query);
  const rows = state.data ?? [];
  const apps = useOrganizationApps();
  const sources = useInteractionSources(organizationId, rows, apps.enabled("calendar"));
  const [expanded, setExpanded] = useState(false);
  // Leave the section only while its first view is empty; after a scope change, keep the filter.
  const empty = mode === initialMode && pages.pageIndex === 0 && state.data?.length === 0;
  return (
    <PanelSection
      id="interactions"
      empty={empty}
      aria-label="Customer interaction timeline"
      title="Customer interactions"
      actions={
        <FilterBar
          aria-label="Interaction filters"
          fields={interactionScopeFields}
          value={interactionScopeValue(mode)}
          onValueChange={(value) => {
            const next = interactionScopeMode(value, mode);
            if (next === mode) return;
            setMode(next);
            setExpanded(false);
            pages.reset();
          }}
        />
      }
    >
      <CrmResourceBoundary
        compact
        noun="interactions"
        state={state}
        onRetry={() => void query.refetch()}
        loading={
          <div role="status" aria-label="Loading customer interactions">
            <ol className={recordRows} aria-hidden="true">
              {[0, 1, 2].map((key) => (
                <li key={key} className={interactionRow}>
                  <p className="text-sm">
                    <SkeletonText width="16rem" />
                  </p>
                  <div className="text-xs">
                    <SkeletonText width="10rem" />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        }
      >
        {(loaded) =>
          loaded.length === 0 ? (
            <ContentNotice variant="inline" title="No interactions in this view" />
          ) : (
            <>
              <ol className={recordRows}>
                {newest(loaded, expanded || pages.pageIndex > 0).map((row) => (
                  <InteractionRow
                    key={row.entityId}
                    kind={row.kind}
                    occurredAt={row.occurredAt}
                    summary={
                      <RecordOverlayLink
                        entityId={row.entityId}
                        className="underline-offset-4 hover:underline"
                        aria-label={`Open interaction: ${row.summary}`}
                      >
                        {row.summary}
                      </RecordOverlayLink>
                    }
                    details={[
                      <span key="contacts" className="flex flex-wrap gap-x-2">
                        {row.participants.map((participant) => (
                          <RecordOverlayLink
                            key={participant.contactEntityId}
                            entityId={participant.contactEntityId}
                            className="underline-offset-4 hover:text-foreground hover:underline"
                          >
                            {participant.name}
                          </RecordOverlayLink>
                        ))}
                      </span>,
                    ]}
                    source={
                      <MeetingSourceLink source={sources[row.entityId]} className="max-w-full" />
                    }
                  />
                ))}
              </ol>
              {pages.pageIndex === 0 && (
                <ShowMore
                  total={loaded.length}
                  expanded={expanded}
                  onExpandedChange={setExpanded}
                />
              )}
            </>
          )
        }
      </CrmResourceBoundary>
      {(expanded || pages.pageIndex > 0) && (pages.pageIndex > 0 || rows.length === pageSize) && (
        <Pager
          name="Customer interactions"
          pageIndex={pages.pageIndex}
          pageCount={-1}
          canPrevious={pages.pageIndex > 0}
          canNext={rows.length === pageSize}
          disabled={query.isFetching}
          onPageChange={(pageIndex) => {
            const last = rows.at(-1);
            if (pageIndex < pages.pageIndex) pages.previous();
            else if (last)
              pages.next({ beforeOccurredAt: last.occurredAt, beforeEntityId: last.entityId });
          }}
        />
      )}
    </PanelSection>
  );
}

const pageSize = 50;
const interactionRow = "grid min-w-0 gap-1 rounded-md px-2 py-1.5 hover:bg-row-hover";
