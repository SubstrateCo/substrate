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
import { PanelSection, type PanelCreate } from "@/components/records/panel/panel-section";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { useRecordLinkMutation } from "@/queries/records/links";
import { relatedRecordsOptions, type RelatedRecordGroup } from "@/queries/records/related";
import { Link2, Unlink } from "lucide-react";

export function RelatedPanel({
  entityId,
  structureTitle = "Related records",
  canEdit = false,
  excludeRelations,
  excludeStructureTypes,
  excludeLinkIds,
  structureCreate,
  renderStructureDescription,
  show = "both",
}: {
  entityId: string;
  structureTitle?: string;
  canEdit?: boolean;
  excludeRelations?: readonly string[];
  excludeStructureTypes?: readonly string[];
  excludeLinkIds?: readonly string[];
  structureCreate?: PanelCreate | false;
  renderStructureDescription?: (record: RecordRelation) => ReactNode;
  show?: "both" | RelatedRecordGroup;
}) {
  return (
    <>
      {show !== "links" && (
        <RelatedGroup
          entityId={entityId}
          group="structure"
          title={structureTitle}
          create={structureCreate}
          exclude={(record) => Boolean(excludeStructureTypes?.includes(record.entityType))}
          renderDescription={renderStructureDescription}
        />
      )}
      {show !== "structure" && (
        <RelatedGroup
          key={entityId}
          entityId={entityId}
          group="links"
          title="Linked records"
          canEdit={canEdit}
          exclude={(record) =>
            Boolean(
              excludeRelations?.includes(record.relation) ||
              excludeLinkIds?.includes(record.entityId),
            )
          }
        />
      )}
    </>
  );
}

function RelatedGroup({
  entityId,
  group,
  title: groupTitle,
  canEdit = false,
  exclude,
  create,
  renderDescription,
}: {
  entityId: string;
  group: RelatedRecordGroup;
  title: string;
  canEdit?: boolean;
  exclude: (record: RecordRelation) => boolean;
  create?: PanelCreate | false;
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
  const title = records.some((record) => record.fieldId) ? "Related records" : groupTitle;
  type LinkDialog = { otherEntityId: string } & (
    | { remove: false }
    | { remove: true; title: string }
  );
  const [dialog, setDialog] = useState<LinkDialog | null>(null);
  const open = (next: LinkDialog) => {
    mutation.reset();
    setDialog(next);
  };
  const empty = state.status === "ready" && !records.length && !query.hasNextPage;
  if (group === "structure" && !create && (state.status === "loading" || (empty && !panel)))
    return null;
  const close = () => setDialog(null);
  const editable = canEdit && !!state.data;
  const dialogProps = { pending: mutation.isPending, error: mutation.error, onClose: close };
  const submit = () => {
    if (editable && dialog)
      mutation.mutate(
        { otherEntityId: dialog.otherEntityId, remove: dialog.remove },
        { onSuccess: close },
      );
  };
  return (
    <PanelSection
      id={group === "structure" ? "related" : "links"}
      empty={empty}
      create={
        group === "structure"
          ? create
          : editable && {
              label: "Link record",
              icon: Link2,
              onClick: () => open({ remove: false, otherEntityId: "" }),
            }
      }
      overlay={
        editable &&
        dialog &&
        (!dialog.remove ? (
          <FormDialog
            title="Link record"
            saveLabel="Link record"
            description="Link related work without sharing either record or changing access."
            {...dialogProps}
            disabled={!dialog.otherEntityId}
            onSubmit={submit}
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
              onChange={(otherEntityId) => setDialog({ remove: false, otherEntityId })}
            />
          </FormDialog>
        ) : (
          <ConfirmDialog
            title={`Unlink ${dialog.title}?`}
            description="Remove this context link. Both records and their access stay unchanged."
            destructive
            confirmLabel="Unlink record"
            {...dialogProps}
            onConfirm={submit}
          />
        ))
      }
      title={title}
      aria-label={title}
    >
      {state.status === "loading" && (
        <LoadingState label={`Loading ${title.toLowerCase()}`} variant="inline" />
      )}
      {state.status !== "loading" && !state.data && (
        <ErrorState
          variant="inline"
          title="Related records unavailable"
          onRetry={
            state.status === "error"
              ? () => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
              : undefined
          }
        />
      )}
      {state.data && (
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
                          onClick={() =>
                            open({
                              remove: true,
                              otherEntityId: record.entityId,
                              title: record.title,
                            })
                          }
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
              pending={query.isFetchingNextPage}
              disabled={query.isFetching}
              onClick={() => {
                if (!query.isFetching) void query.fetchNextPage();
              }}
            >
              Show more {title.toLowerCase()}
            </PendingButton>
          )}
        </>
      )}
    </PanelSection>
  );
}
