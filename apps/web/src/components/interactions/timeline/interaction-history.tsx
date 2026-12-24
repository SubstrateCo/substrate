import type { ContactTimelineMode } from "@substrate/contracts/contacts/records";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { InteractionChangeDialog, type InteractionChange } from "../editor/interaction-dialogs";
import { editInteractionPrompt } from "../editor/interaction-prompt";
import {
  interactionScopeMode,
  interactionScopeValue,
  type InteractionScopeFieldId,
} from "../filters/interaction-filters";
import { hasInteractionEdits, type InteractionFields } from "../interaction-availability";
import { RecordOverlayLink } from "../interaction-link";
import {
  interactionTypes,
  type InteractionRow,
  type InteractionSources,
} from "../interaction-types";
import { useInteractionFields } from "../use-interaction-fields";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import { Pager, useCursorPages } from "@/components/data-table";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar, type FilterField } from "@/components/filters";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { recordRows } from "@/components/layout/record-section";
import { PanelList } from "@/components/records/panel/panel-list";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { contactTimelineOptions } from "@/queries/contact-records/options";
import { interactionsOptions } from "@/queries/context/interactions";
import { keepPageWhileTurning } from "@/queries/pagination/page-turn";
import { MessageSquare, Pencil, Trash2, Users } from "lucide-react";

type HistoryEntry = Pick<InteractionRow, "entityId" | "kind" | "occurredAt" | "summary">;

function HistoryRow({
  fields,
  row,
  participants,
  actions,
  source,
}: {
  fields: InteractionFields;
  row: HistoryEntry;
  participants?: InteractionRow["participants"];
  actions?: ReactNode;
  source?: InteractionSources[string];
}) {
  const { label, icon: Icon } = interactionTypes[fields.kind ? row.kind : "other"];
  const summary = fields.summary ? row.summary : "Interaction";
  return (
    <Item asChild size="xs" alignment="start">
      <li className="group/row">
        <ItemMedia>
          <span className="flex size-6 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Icon aria-hidden="true" className="size-3.5" />
          </span>
        </ItemMedia>
        <ItemContent>
          <div className="mb-0.5 line-clamp-3 text-sm wrap-anywhere whitespace-pre-wrap">
            <RecordOverlayLink
              entityId={row.entityId}
              className="underline-offset-4 hover:underline"
              aria-label={`Open interaction: ${summary}`}
            >
              {summary}
            </RecordOverlayLink>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            {fields.kind && <span>{label}</span>}
            {fields.kind && fields.when && <span aria-hidden>·</span>}
            {fields.when && <Timestamp value={row.occurredAt} format="datetime" />}
            {participants && (
              <>
                {(fields.kind || fields.when) && <span aria-hidden>·</span>}
                <span className="flex flex-wrap gap-x-2">
                  {participants.map(({ contactEntityId, name }) => (
                    <RecordOverlayLink
                      key={contactEntityId}
                      entityId={contactEntityId}
                      className="underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {name}
                    </RecordOverlayLink>
                  ))}
                </span>
              </>
            )}
          </div>
          <MeetingSourceLink source={source} className="max-w-full" />
        </ItemContent>
        {actions && (
          <div className="-my-1 self-start">
            <ItemActions>{actions}</ItemActions>
          </div>
        )}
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
  const askAgent = useAgentAction();
  const fields = useInteractionFields();
  const change = selected.value?.action === "edit" && !canEdit ? undefined : selected.value;
  const [expanded, setExpanded] = useState(false);
  return (
    <PanelSection
      id="interactions"
      empty={state.data?.length === 0}
      create={onCreate && { label: "New interaction", icon: MessageSquare, onClick: onCreate }}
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
    >
      <RecordResourceBoundary
        compact
        noun="interactions"
        state={state}
        onRetry={() => void query.refetch()}
      >
        {(interactions) =>
          interactions.length === 0 ? (
            <ContentNotice variant="inline" title="No interactions recorded" />
          ) : (
            <PanelList rows={interactions} expanded={expanded} onExpandedChange={setExpanded}>
              {(rows) => (
                <ol className={recordRows}>
                  {rows.map((interaction) => {
                    const editable = canEdit && hasInteractionEdits(fields, interaction);
                    return (
                      <HistoryRow
                        fields={fields}
                        key={interaction.entityId}
                        row={interaction}
                        source={sources[interaction.entityId]}
                        actions={
                          (editable || interaction.canDelete) && (
                            <RowActions label="Interaction actions">
                              {editable && (
                                <RowAction
                                  label="Edit interaction"
                                  onClick={() => {
                                    const edit = () =>
                                      selected.open({ ...interaction, action: "edit" });
                                    if (fields.create)
                                      askAgent(editInteractionPrompt(interaction), edit);
                                    else edit();
                                  }}
                                >
                                  <Pencil aria-hidden />
                                </RowAction>
                              )}
                              {interaction.canDelete && (
                                <RowAction
                                  label="Delete interaction"
                                  destructive
                                  onClick={() =>
                                    selected.open({ ...interaction, action: "delete" })
                                  }
                                >
                                  <Trash2 aria-hidden />
                                </RowAction>
                              )}
                            </RowActions>
                          )
                        }
                      />
                    );
                  })}
                </ol>
              )}
            </PanelList>
          )
        }
      </RecordResourceBoundary>
    </PanelSection>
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
  initialMode: ContactTimelineMode;
}) {
  const { organizationId } = useWorkspaceScope();
  const [mode, setMode] = useState(initialMode);
  const fields = useInteractionFields();
  const pages = useCursorPages<{ beforeOccurredAt: string; beforeEntityId: string }>();
  const options = contactTimelineOptions(organizationId, entityId, mode, pages.cursor ?? null);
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
  const empty = mode === initialMode && pages.pageIndex === 0 && state.data?.length === 0;
  const last = rows.length === 50 ? rows.at(-1) : undefined;
  const pager =
    (expanded || pages.pageIndex > 0) &&
    pages.pager(
      "Customer interactions",
      last && { beforeOccurredAt: last.occurredAt, beforeEntityId: last.entityId },
      query.isFetching,
    );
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
      <RecordResourceBoundary
        compact
        noun="interactions"
        state={state}
        onRetry={() => void query.refetch()}
        loading={<LoadingState label="Loading customer interactions" variant="inline" />}
      >
        {(loaded) =>
          loaded.length === 0 ? (
            <ContentNotice variant="inline" title="No interactions in this view" />
          ) : (
            <PanelList
              rows={loaded}
              expanded={expanded}
              onExpandedChange={pages.pageIndex === 0 ? setExpanded : undefined}
            >
              {(visible) => (
                <ol className={recordRows}>
                  {visible.map((row) => (
                    <HistoryRow
                      fields={fields}
                      key={row.entityId}
                      row={row}
                      participants={row.participants}
                      source={sources[row.entityId]}
                    />
                  ))}
                </ol>
              )}
            </PanelList>
          )
        }
      </RecordResourceBoundary>
      {pager && <Pager {...pager} />}
    </PanelSection>
  );
}
