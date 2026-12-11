import { contextEntityTypes } from "@substrate/contracts/context/input";

import { useInfiniteQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { RecordPicker } from "../record-picker";
import { RelatedRecords, type RecordRelation } from "./related-records";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { RowAction } from "@/components/layout/actions/row-actions";
import { RecordSectionAction } from "@/components/layout/record-section";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { useRecordLinkMutation } from "@/queries/records/links";
import { relatedRecordsOptions, type RelatedRecordGroup } from "@/queries/records/related";
import { Link2, Plus, Unlink } from "lucide-react";

export function RelatedPanel({
  entityId,
  structure = true,
  structureTitle = "Related records",
  canEdit = false,
  excludeRelations,
  excludeStructureTypes,
  excludeLinkIds,
  structureActions,
  structureAdd,
  renderStructureDescription,
  show = "both",
}: {
  entityId: string;
  structure?: boolean;
  /** Names what the structural neighbors are, such as "Companies and deals". */
  structureTitle?: string;
  canEdit?: boolean;
  excludeRelations?: readonly string[];
  /** Record kinds another section of the panel already lists. */
  excludeStructureTypes?: readonly string[];
  /** Linked records another section of the panel already lists, such as open follow-ups. */
  excludeLinkIds?: readonly string[];
  structureActions?: ReactNode;
  /** The structure's add action while it has nothing to show. */
  structureAdd?: ReactNode;
  renderStructureDescription?: (record: RecordRelation) => ReactNode;
  /** Panels list structure near the top and linked records with the other context. */
  show?: "both" | RelatedRecordGroup;
}) {
  return (
    <>
      {structure && show !== "links" && (
        <RelatedGroup
          entityId={entityId}
          group="structure"
          title={structureTitle}
          actions={structureActions}
          add={structureAdd}
          exclude={(record) => !!excludeStructureTypes?.includes(record.entityType)}
          renderDescription={renderStructureDescription}
        />
      )}
      {show !== "structure" && (
        <RelatedGroup
          entityId={entityId}
          group="links"
          title="Linked records"
          canEdit={canEdit}
          exclude={(record) =>
            !!excludeRelations?.includes(record.relation) ||
            !!excludeLinkIds?.includes(record.entityId)
          }
        />
      )}
    </>
  );
}

function RelatedGroup({
  entityId,
  group,
  title,
  canEdit = false,
  exclude,
  actions,
  add,
  renderDescription,
}: {
  entityId: string;
  group: RelatedRecordGroup;
  title: string;
  canEdit?: boolean;
  exclude: (record: RecordRelation) => boolean;
  actions?: ReactNode;
  add?: ReactNode;
  renderDescription?: (record: RecordRelation) => ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const panel = useRecordPanel();
  const options = relatedRecordsOptions(organizationId, entityId, group);
  const query = useInfiniteQuery({ ...options, retryOnMount: false });
  useFirstPageOnLeave(options.queryKey);
  const state = resourceState(query);
  const records = (state.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (record) => !exclude(record),
  );
  const mutation = useRecordLinkMutation(organizationId, entityId);
  const [dialog, setDialog] = useState<
    { kind: "add"; otherEntityId: string } | { kind: "remove"; record: RecordRelation } | null
  >(null);
  const retry = () => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch());
  const empty = state.status === "ready" && !records.length && !query.hasNextPage;
  const openLink = () => {
    mutation.reset();
    setDialog({ kind: "add", otherEntityId: "" });
  };
  // Structure is useful only when the record has structural neighbors.
  const emptyStructure = group === "structure" && !actions;
  if (emptyStructure && (state.status === "loading" || (empty && !panel))) return null;
  let body: ReactNode;
  if (state.status === "loading") {
    body = <LoadingState label={`Loading ${title.toLowerCase()}`} variant="inline" />;
  } else if (!state.data) {
    body = (
      <ErrorState
        variant="inline"
        title="Related records unavailable"
        onRetry={state.status === "error" ? retry : undefined}
      />
    );
  } else {
    body = (
      <>
        {records.length ? (
          <RelatedRecords
            records={records}
            renderDescription={renderDescription}
            renderActions={
              canEdit
                ? (record) =>
                    record.relation === "related_to" && (
                      <RowAction
                        label={`Unlink ${record.title}`}
                        destructive
                        disabled={mutation.isPending}
                        onClick={() => {
                          mutation.reset();
                          setDialog({ kind: "remove", record });
                        }}
                      >
                        <Unlink aria-hidden="true" />
                      </RowAction>
                    )
                : undefined
            }
          />
        ) : (
          <ContentNotice variant="inline" title="No linked records you can access" />
        )}
        {query.hasNextPage && (
          <PendingButton
            variant="outline"
            size="sm"
            pending={query.isFetching}
            onClick={() => {
              if (!query.isFetching) void query.fetchNextPage();
            }}
          >
            Show more {title.toLowerCase()}
          </PendingButton>
        )}
      </>
    );
  }
  const dialogs = (
    <>
      {canEdit && dialog?.kind === "add" && state.data && (
        <FormDialog
          title="Link record"
          saveLabel="Link record"
          description="Link related work without sharing either record or changing access."
          pending={mutation.isPending}
          disabled={!dialog.otherEntityId}
          error={mutation.error}
          onClose={() => setDialog(null)}
          onSubmit={() =>
            mutation.mutate(
              { otherEntityId: dialog.otherEntityId, remove: false },
              { onSuccess: () => setDialog(null) },
            )
          }
        >
          <RecordPicker
            label="Record"
            kinds={contextEntityTypes}
            value={dialog.otherEntityId}
            excludeIds={[
              entityId,
              ...records
                .filter((record) => record.relation === "related_to")
                .map((record) => record.entityId),
            ]}
            disabled={mutation.isPending}
            onChange={(otherEntityId) => setDialog({ kind: "add", otherEntityId })}
          />
        </FormDialog>
      )}
      {canEdit && dialog?.kind === "remove" && state.data && (
        <ConfirmDialog
          title={`Unlink ${dialog.record.title}?`}
          description="Remove this context link. Both records and their access stay unchanged."
          destructive
          confirmLabel="Unlink record"
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            mutation.mutate(
              { otherEntityId: dialog.record.entityId, remove: true },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      )}
    </>
  );
  return (
    <PanelSection
      id={group === "structure" ? "related" : "links"}
      empty={empty}
      add={
        group === "structure"
          ? add
          : canEdit &&
            state.data && (
              <PanelAddAction
                label="Link record"
                icon={<Link2 aria-hidden="true" />}
                onClick={openLink}
              />
            )
      }
      overlay={dialogs}
      title={title}
      aria-label={title}
      actions={
        actions ??
        (canEdit && state.data && (
          <RecordSectionAction label="Link record" onClick={openLink}>
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        ))
      }
    >
      {body}
    </PanelSection>
  );
}
