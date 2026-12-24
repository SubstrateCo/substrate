import type { ContactRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useRef, type ReactNode } from "react";

import { RecordEditor, type EditorRecord } from "../changes/record-editor";
import { singularLabels } from "../record-kinds";
import { FollowUps } from "./follow-ups";
import { interactionScope, type useRecordDetail } from "./use-record-detail";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { InteractionRollup } from "@/components/interactions/timeline/interaction-history";
import { RecordFieldValues } from "@/components/objects/record-field-values";
import { RecordActivity } from "@/components/records/activity/record-activity";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordProperties,
} from "@/components/records/detail/record-detail-layout";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useArchiveRecord } from "@/queries/records/archive";
import { Archive, RotateCcw } from "lucide-react";

type DetailProps = ReturnType<typeof useRecordDetail>["detail"] & {
  name: string;
  subtitle?: ReactNode;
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
  const archive = canArchive
    ? {
        label: archived ? "Restore" : "Archive",
        icon: archived ? <RotateCcw aria-hidden="true" /> : <Archive aria-hidden="true" />,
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
        name={name}
        archived={archived}
        summary={
          <>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
            <RecordDescription description={summary} />
          </>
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
        {followUps.enabled && (
          <FollowUps entityId={entityId} name={name} kind={entityType} canCreate={canEdit} />
        )}
        {kind !== "contacts" && (
          <InteractionRollup entityId={entityId} initialMode={interactionScope} />
        )}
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
          title={`${archived ? "Restore" : "Archive"} ${name}?`}
          description={
            archived
              ? "This record will appear in active lists and customer pickers again. Its access does not change."
              : "Hide this record from active lists and new customer links. History stays available. Related contacts and tasks are not archived or completed."
          }
          confirmLabel={archived ? "Restore record" : "Archive record"}
          errorDescription="Couldn’t change this record’s archive state. Try again."
          onConfirm={() =>
            archiveMutation.mutate({ entityId, archived: !archived }, { onSuccess: close })
          }
        />
      )}
    </>
  );
}
