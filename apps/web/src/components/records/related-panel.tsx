import { contextEntityTypes } from "@substrate/contracts/context/input";

import { useInfiniteQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { RecordPicker } from "./record-picker";
import { RelatedRecords, type RecordRelation } from "./related-records";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { FormDialog } from "@/components/feedback/form-dialog";
import { LoadingState } from "@/components/feedback/loading-state";
import { PendingButton } from "@/components/feedback/pending-button";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { RecordSection, RecordSectionAction } from "@/components/layout/record-section";
import { RowAction } from "@/components/layout/row-actions";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useFirstPageOnLeave } from "@/queries/first-page";
import { useRecordLinkMutation } from "@/queries/records/links";
import { relatedRecordsOptions } from "@/queries/records/related";
import { Plus, Unlink } from "lucide-react";

export function RelatedPanel({
  entityId,
  structure = true,
  canEdit = false,
  excludeRelations,
  structureActions,
  renderStructureDescription,
}: {
  entityId: string;
  structure?: boolean;
  canEdit?: boolean;
  excludeRelations?: readonly string[];
  structureActions?: ReactNode;
  renderStructureDescription?: (record: RecordRelation) => ReactNode;
}) {
  return (
    <>
      {structure && (
        <RelatedGroup
          entityId={entityId}
          group="structure"
          title="Structure"
          actions={structureActions}
          renderDescription={renderStructureDescription}
        />
      )}
      <RelatedGroup
        entityId={entityId}
        group="links"
        title="Linked records"
        canEdit={canEdit}
        excludeRelations={excludeRelations}
      />
    </>
  );
}

function RelatedGroup({
  entityId,
  group,
  title,
  canEdit = false,
  excludeRelations,
  actions,
  renderDescription,
}: {
  entityId: string;
  group: "structure" | "links";
  title: string;
  canEdit?: boolean;
  excludeRelations?: readonly string[];
  actions?: ReactNode;
  renderDescription?: (record: RecordRelation) => ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const options = relatedRecordsOptions(organizationId, entityId, group);
  const query = useInfiniteQuery({ ...options, retryOnMount: false });
  useFirstPageOnLeave(options.queryKey);
  const state = resourceState(query);
  const records = (state.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (record) => !excludeRelations?.includes(record.relation),
  );
  const mutation = useRecordLinkMutation(organizationId, entityId);
  const [adding, setAdding] = useState(false);
  const [otherEntityId, setOtherEntityId] = useState("");
  const [removing, setRemoving] = useState<RecordRelation | null>(null);
  const retry = () => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch());
  // Structure is useful only when the record has structural neighbors.
  const emptyStructure = group === "structure" && !actions;
  if (
    emptyStructure &&
    (state.status === "loading" || (state.status === "ready" && !records.length))
  )
    return null;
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
        {state.status === "stale" && (
          <StaleNotice title="Couldn’t refresh related records" onRetry={retry} />
        )}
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
                          setRemoving(record);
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
  return (
    <RecordSection
      title={title}
      aria-label={title}
      actions={
        actions ??
        (canEdit && state.data && (
          <RecordSectionAction
            label="Link record"
            onClick={() => {
              mutation.reset();
              setOtherEntityId("");
              setAdding(true);
            }}
          >
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        ))
      }
    >
      {body}
      {canEdit && adding && state.data && (
        <FormDialog
          title="Link record"
          saveLabel="Link record"
          description="Link related work without sharing either record or changing access."
          pending={mutation.isPending}
          disabled={!otherEntityId}
          error={mutation.error}
          onClose={() => setAdding(false)}
          onSubmit={() =>
            mutation.mutate({ otherEntityId, remove: false }, { onSuccess: () => setAdding(false) })
          }
        >
          <RecordPicker
            label="Record"
            kinds={contextEntityTypes}
            value={otherEntityId}
            excludeIds={[
              entityId,
              ...records
                .filter((record) => record.relation === "related_to")
                .map((record) => record.entityId),
            ]}
            disabled={mutation.isPending}
            onChange={setOtherEntityId}
          />
        </FormDialog>
      )}
      {canEdit && removing && state.data && (
        <ConfirmDialog
          title={`Unlink ${removing.title}?`}
          description="Remove this context link. Both records and their access stay unchanged."
          destructive
          confirmLabel="Unlink record"
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            mutation.mutate(
              { otherEntityId: removing.entityId, remove: true },
              { onSuccess: () => setRemoving(null) },
            )
          }
        />
      )}
    </RecordSection>
  );
}
