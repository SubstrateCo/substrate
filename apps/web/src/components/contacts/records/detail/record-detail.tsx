import type { ContactRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useRef, type ReactNode } from "react";

import { RecordEditor, type EditorRecord } from "../changes/record-editor";
import { singularLabels } from "../record-kinds";
import { FollowUps, NewFollowUp } from "./follow-ups";
import type { useRecordDetail } from "./use-record-detail";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { RecordFieldValues } from "@/components/objects/record-field-values";
import { RecordActivity } from "@/components/records/activity/record-activity";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordProperties,
} from "@/components/records/detail/record-detail-layout";
import { entityKinds } from "@/components/records/entity-kinds";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { initials } from "@/lib/people/initials";
import { useArchiveRecord } from "@/queries/records/archive";
import { Archive, RotateCcw } from "lucide-react";

type DetailProps = ReturnType<typeof useRecordDetail>["detail"] & {
  name: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  summary?: string | null;
  archived: boolean;
  capabilities: ContactRecordCapabilities;
  properties?: ReactNode;
  children?: ReactNode;
  discussionActions?: ReactNode;
  editor: EditorRecord;
};

export function RecordDetail({
  children,
  discussionActions,
  followUps,
  editor,
  dialog,
  open,
  close,
  entityId,
  kind,
  name,
  subtitle,
  actions,
  summary,
  archived,
  capabilities,
  properties,
}: DetailProps) {
  const { organizationId } = useWorkspaceScope();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const archiveMutation = useArchiveRecord(organizationId, editor.kind);
  const { canArchive, canEdit } = capabilities;
  const entityType = singularLabels[kind];
  const canFollowUp = followUps.enabled && canEdit;
  const hasActions = actions || canFollowUp;
  const archiveLabel = archived ? "Restore" : "Archive";
  const ArchiveIcon = archived ? RotateCcw : Archive;
  const Icon = entityKinds[entityType].icon;
  const archive = canArchive
    ? {
        label: archiveLabel,
        icon: <ArchiveIcon aria-hidden="true" />,
        onSelect: () => open("archive"),
      }
    : null;
  return (
    <>
      <RecordDetailLayout
        panel={entityType}
        tools={{
          edit: canArchive
            ? {
                onEdit: () => open("edit"),
                disabled: !canEdit,
              }
            : undefined,
          menu: <RecordActionsMenu triggerRef={menuTrigger} tools={[]} finalAction={archive} />,
        }}
        name={
          <span className="flex min-w-0 flex-col items-center gap-3 pt-3 text-center text-xl">
            {entityType === "contact" ? (
              <Avatar aria-hidden="true" variant="picture">
                <AvatarFallback>{initials(name)}</AvatarFallback>
              </Avatar>
            ) : (
              <span className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-inset text-muted-foreground">
                <Icon aria-hidden="true" className="size-7" />
              </span>
            )}
            <span className="min-w-0 wrap-anywhere">{name}</span>
          </span>
        }
        archived={archived}
        summary={
          (subtitle || hasActions || summary) && (
            <div className="grid min-w-0 gap-4">
              {subtitle && <p className="text-center text-sm text-muted-foreground">{subtitle}</p>}
              {hasActions && (
                <div
                  role="group"
                  aria-label={entityType === "contact" ? "Contact actions" : "Company actions"}
                  className="flex flex-wrap items-center justify-center gap-2 pt-1"
                >
                  {actions}
                  {canFollowUp && <NewFollowUp entityId={entityId} name={name} kind={entityType} />}
                </div>
              )}
              <RecordDescription description={summary} />
            </div>
          )
        }
        properties={properties && <RecordProperties>{properties}</RecordProperties>}
      >
        <RecordFieldValues
          key={entityId}
          objectKey={entityType}
          entityId={entityId}
          canEdit={canEdit}
        />
        {children}
        {followUps.enabled && <FollowUps entityId={entityId} />}
        <RecordAttachments entityType={entityType} entityId={entityId} canEdit={canEdit} />
        <RecordDiscussion entityId={entityId} archived={archived} />
        <WorkDiscussions entityId={entityId} sourceType={entityType} actions={discussionActions} />
        <RelatedPanel
          entityId={entityId}
          show="links"
          canEdit={canEdit}
          excludeLinkIds={followUps.ids}
        />
        <RecordActivity entityId={entityId} />
      </RecordDetailLayout>
      {dialog === "edit" && <RecordEditor {...editor} onClose={close} />}
      {dialog === "archive" && (
        <ConfirmDialog
          pending={archiveMutation.isPending}
          error={archiveMutation.error}
          onClose={close}
          title={`${archiveLabel} ${name}?`}
          description={
            archived
              ? "This record will appear in active lists and customer pickers again. Its access does not change."
              : "Hide this record from active lists and new customer links. History stays available. Related contacts and tasks are not archived or completed."
          }
          confirmLabel={`${archiveLabel} record`}
          errorDescription="Couldn’t change this record’s archive state. Try again."
          onConfirm={() =>
            archiveMutation.mutate({ entityId, archived: !archived }, { onSuccess: close })
          }
        />
      )}
    </>
  );
}
