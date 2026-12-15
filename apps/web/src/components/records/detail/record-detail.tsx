import type { CrmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { Link } from "@tanstack/react-router";

import { useRef, type ReactNode } from "react";

import { interactionScope, type useRecordDetail } from "./use-record-detail";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { InteractionRollup } from "@/components/interactions/timeline/interaction-history";
import { BackLink } from "@/components/layout/page-header";
import { RecordActivity } from "@/components/records/activity/record-activity";
import { RecordChangeDialogs } from "@/components/records/changes/record-change-dialogs";
import type { RecordDraft } from "@/components/records/changes/record-editor";
import { FollowUps } from "@/components/records/detail/follow-ups";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordProperties,
  type RecordTool,
} from "@/components/records/detail/record-detail-layout";
import {
  useRecordManagement,
  type ResponsibleRecord,
} from "@/components/records/management/record-management";
import { RecordResponsible } from "@/components/records/management/record-responsible";
import { singularLabels } from "@/components/records/record-kinds";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { directoryLink } from "@/lib/navigation/record-links";
import { Archive, RotateCcw } from "lucide-react";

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
  draft: () => RecordDraft;
};

export function RecordDetail({
  children,
  discussionActions,
  followUps,
  draft,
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
  const { canArchive, canEdit } = capabilities;
  const entityType = singularLabels[kind];
  const management = useRecordManagement({
    entityId,
    name,
    noun: entityType,
    capabilities,
    record: ownerRecord,
    enabled: kind === "deals",
    onRestoreFocus: () => menuTrigger.current?.focus(),
  });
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
                onEdit: () =>
                  kind === "deals"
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
              tools={[...management.tools, ...tools]}
              finalAction={archive}
            />
          ),
        }}
        back={
          kind === "deals" && (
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
      {management.dialogs}
      {(dialog === "edit" || dialog === "archive") && (
        <RecordChangeDialogs
          dialog={dialog}
          kind={kind}
          entityId={entityId}
          name={name}
          archived={archived}
          record={draft()}
          onClose={close}
        />
      )}
    </>
  );
}
