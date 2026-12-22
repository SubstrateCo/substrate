import type { CrmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { Link } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { RecordEditor, type EditorRecord } from "../changes/record-editor";
import {
  RecordOwnerDialog,
  RecordResponsible,
  RecordSharingDialog,
  type ResponsibleRecord,
} from "../management/record-management";
import { singularLabels } from "../record-kinds";
import { FollowUps } from "./follow-ups";
import { interactionScope, type useRecordDetail } from "./use-record-detail";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { InteractionRollup } from "@/components/interactions/timeline/interaction-history";
import { BackLink } from "@/components/layout/page-layout/page-header";
import { RecordActivity } from "@/components/records/activity/record-activity";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordProperties,
  type RecordTool,
} from "@/components/records/detail/record-detail-layout";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { directoryLink } from "@/lib/navigation/record-links";
import { crmTimelineOptions } from "@/queries/crm/options";
import { useArchiveRecord } from "@/queries/records/archive";
import { Archive, RotateCcw, UserPlus, UserRound } from "lucide-react";

type DetailProps = ReturnType<typeof useRecordDetail>["detail"] & {
  name: string;
  subtitle?: ReactNode;
  summary?: string | null;
  archived: boolean;
  capabilities: CrmRecordCapabilities;
  ownerRecord?: ResponsibleRecord;
  tools?: RecordTool[];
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
  ownerRecord,
  tools = [],
  properties,
}: DetailProps) {
  const { organizationId } = useWorkspaceScope();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const askAgent = useAgentAction();
  const [manageDialog, setManageDialog] = useState<"share" | "owner" | null>(null);
  const archiveMutation = useArchiveRecord(organizationId, editor.kind);
  const { canArchive, canEdit } = capabilities;
  const entityType = singularLabels[kind];
  const isDeal = kind === "deals";
  const canShare = isDeal && capabilities.canManageAccess;
  const canReassign = isDeal && capabilities.canReassign && Boolean(ownerRecord);
  const managementTools: RecordTool[] = [
    ...(canShare
      ? [
          {
            label: "Share",
            icon: <UserPlus aria-hidden="true" />,
            onSelect: () => setManageDialog("share"),
          },
        ]
      : []),
    ...(canReassign
      ? [
          {
            label: "Change owner",
            icon: <UserRound aria-hidden="true" />,
            onSelect: () => setManageDialog("owner"),
          },
        ]
      : []),
    ...tools,
  ];
  const archive = canArchive
    ? {
        label: archived ? "Restore" : "Archive",
        icon: archived ? <RotateCcw aria-hidden="true" /> : <Archive aria-hidden="true" />,
        onSelect: () => open("archive"),
      }
    : null;
  const closeManage = () => setManageDialog(null);
  const restoreFocus = () => menuTrigger.current?.focus();
  return (
    <>
      <RecordDetailLayout
        panel={entityType}
        tools={{
          edit: canArchive
            ? {
                onEdit: () =>
                  isDeal
                    ? askAgent(
                        recordPrompt(
                          "deal",
                          entityId,
                          name,
                          (token) => `Update ${token}. Changes: `,
                          "crm",
                        ),
                        () => open("edit"),
                      )
                    : open("edit"),
                disabled: !canEdit,
              }
            : undefined,
          menu: (
            <RecordActionsMenu
              triggerRef={menuTrigger}
              tools={managementTools}
              finalAction={archive}
            />
          ),
        }}
        back={
          isDeal && (
            <BackLink>
              <Link {...directoryLink(organizationId, kind)}>Back to {kind}</Link>
            </BackLink>
          )
        }
        name={name}
        archived={archived}
        summary={
          <>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
            <RecordDescription description={summary} />
          </>
        }
        properties={
          properties && (
            <RecordProperties>
              {ownerRecord && <RecordResponsible actorEntityId={ownerRecord.ownerActorEntityId} />}
              {properties}
            </RecordProperties>
          )
        }
      >
        {children}
        {followUps.enabled && (
          <FollowUps entityId={entityId} name={name} kind={entityType} canCreate={canEdit} />
        )}
        {kind !== "contacts" && (
          <InteractionRollup
            entityId={entityId}
            initialMode={interactionScope}
            timelineOptions={crmTimelineOptions}
          />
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
      {manageDialog === "share" && canShare && (
        <RecordSharingDialog
          entityId={entityId}
          name={name}
          noun={entityType}
          onClose={closeManage}
          onRestoreFocus={restoreFocus}
        />
      )}
      {manageDialog === "owner" && canReassign && ownerRecord && (
        <RecordOwnerDialog
          entityId={entityId}
          name={name}
          record={ownerRecord}
          onClose={closeManage}
          onRestoreFocus={restoreFocus}
        />
      )}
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
              : "Hide this record from active lists and new customer links. History stays available. Related contacts, deals, and tasks are not archived or completed."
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
