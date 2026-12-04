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
import { RecordSection, RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { CrmResourceBoundary } from "@/components/records/record-resource-state";
import { Pager, useCursorPages } from "@/components/table";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { interactionsOptions } from "@/queries/context/interactions";
import { crmTimelineOptions } from "@/queries/crm/options";
import { keepPageWhileTurning } from "@/queries/pagination/page-turn";
import { Pencil, Plus, Trash2, Users } from "lucide-react";

export function InteractionRow({
  kind,
  occurredAt,
  summary,
  contact,
  icon = false,
  details = [],
  actions,
  source,
}: {
  kind: InteractionKind;
  occurredAt: string;
  summary: ReactNode;
  contact?: ReactNode;
  icon?: boolean;
  details?: ReactNode[];
  actions?: ReactNode;
  source?: ReactNode;
}) {
  const { icon: Icon, label, textClass } = interactionTypes[kind];
  return (
    <Item asChild size="xs" className="group/row items-start">
      <li>
        {icon && (
          <ItemMedia variant="icon">
            <Icon aria-hidden className={textClass} />
          </ItemMedia>
        )}
        <ItemContent className="min-w-0">
          <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {contact && (
              <span className="min-w-0 text-sm font-medium wrap-anywhere text-foreground">
                {contact}
              </span>
            )}
            {!icon && <span>{label}</span>}
            <Timestamp value={occurredAt} format="datetime" />
            {actions && <span className="ml-auto">{actions}</span>}
          </div>
          <div className="text-sm wrap-anywhere whitespace-pre-wrap">{summary}</div>
          {details.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {details.map((detail, index) => (
                <Fragment key={index}>
                  {index > 0 && <span aria-hidden>·</span>}
                  {detail}
                </Fragment>
              ))}
            </div>
          )}
          {source}
        </ItemContent>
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
  return (
    <RecordSection
      aria-label="Interaction history"
      title="Interaction history"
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
            <ol className={recordRows}>
              {interactions.map((interaction) => (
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
          )
        }
      </CrmResourceBoundary>
      {change && (
        <InteractionChangeDialog
          change={change}
          onClose={selected.close}
          onRestoreFocus={selected.restoreFocus}
        />
      )}
    </RecordSection>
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
  return (
    <RecordSection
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
            pages.reset();
          }}
        />
      }
      description={
        mode === "linked"
          ? "Interactions explicitly linked to this record. No customer-wide activity is implied."
          : "Readable interactions from related contacts and explicit links. A touch does not mean it advanced this pursuit."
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
            <ol className={recordRows}>
              {loaded.map((row) => (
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
          )
        }
      </CrmResourceBoundary>
      {(pages.pageIndex > 0 || rows.length === pageSize) && (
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
    </RecordSection>
  );
}

const pageSize = 50;
const interactionRow = "grid min-w-0 gap-1 rounded-md px-2 py-1.5 hover:bg-row-hover";
