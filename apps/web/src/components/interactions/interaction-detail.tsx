import { entityCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { interactionOrigins, interactionTypes, participantNames } from "./interaction-types";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { Tag } from "@/components/feedback/badges/tag";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import {
  InteractionChangeDialog,
  type InteractionChange,
} from "@/components/interactions/editor/interaction-dialogs";
import { editInteractionPrompt } from "@/components/interactions/editor/interaction-prompt";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { Property } from "@/components/layout/record-section";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { usePageSheet } from "@/components/layout/sheet/page-sheet-context";
import { RecordActivity } from "@/components/records/activity/record-activity";
import { FollowUps } from "@/components/records/detail/follow-ups";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordProperties,
} from "@/components/records/detail/record-detail-layout";
import { useFollowUps } from "@/components/records/detail/use-follow-ups";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Timestamp } from "@/components/time/timestamp";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useInteractionSources } from "@/queries/calendar/interaction-sources";
import { interactionRecordOptions } from "@/queries/context/interactions";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { Trash2 } from "lucide-react";

export function InteractionDetail({
  entityId,
  renderContact,
}: {
  entityId: string;
  renderContact: (contact: { entityId: string; name: string }) => ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const sheet = usePageSheet();
  const query = useQuery(interactionRecordOptions(organizationId, entityId));
  const followUps = useFollowUps(organizationId, entityId);
  const sectionsPending = useRecordSectionsPending(organizationId, entityId, false, true, {
    discussion: true,
    relatedContext: true,
    followUpsPending: followUps.pending,
  });
  const state = resourceState(query);
  const data = state.data;
  const apps = useOrganizationApps();
  const sources = useInteractionSources(
    organizationId,
    data ? [data.interaction] : [],
    apps.enabled("calendar"),
  );
  const change = useStateDialog<InteractionChange>();
  const askAgent = useAgentAction();
  const title = sheet?.label ?? "Interaction";
  if (!data && state.error)
    return (
      <InteractionFrame>
        <PageSheetHeader title={title} />
        <PageSheetBody className="flex flex-col">
          <ErrorState
            title="Couldn’t open this interaction"
            onRetry={state.status === "error" ? () => void query.refetch() : undefined}
          />
        </PageSheetBody>
      </InteractionFrame>
    );
  if (!data || sectionsPending)
    return (
      <InteractionFrame>
        <RecordDetailLoading label="interaction" />
      </InteractionFrame>
    );
  const { interaction } = data;
  const { canEdit } = entityCapabilities({ level: data.level, archived: false });
  const open = (action: InteractionChange["action"]) => {
    const fallback = () => change.open({ ...interaction, entityId, action });
    if (action === "edit") askAgent(editInteractionPrompt({ ...interaction, entityId }), fallback);
    else fallback();
  };
  const kind = interactionTypes[interaction.kind].label;
  return (
    <InteractionFrame>
      <RecordDetailLayout
        panel="interaction"
        headerTitle={title}
        name={
          <>
            {interaction.kind === "other" ? "Interaction" : kind} with{" "}
            {participantNames(interaction.participants)}
          </>
        }
        archived={false}
        tools={{
          edit: canEdit ? { onEdit: () => open("edit"), disabled: false } : undefined,
          menu: interaction.canDelete && (
            <DropdownMenu>
              <MoreActionsTrigger />
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onSelect={() => open("delete")}>
                  <Trash2 aria-hidden="true" />
                  Delete interaction
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }}
        summary={
          <div className="grid gap-2">
            <RecordDescription description={interaction.summary} />
            <MeetingSourceLink source={sources[entityId]} />
          </div>
        }
        properties={
          <RecordProperties>
            <Property label={interaction.participants.length === 1 ? "Contact" : "Contacts"}>
              <span className="flex flex-wrap gap-x-2 gap-y-1">
                {interaction.participants.map((participant) => (
                  <span key={participant.contactEntityId}>
                    {renderContact({
                      entityId: participant.contactEntityId,
                      name: participant.name,
                    })}
                  </span>
                ))}
              </span>
            </Property>
            <Property label="When">
              <span className="flex flex-wrap items-center gap-1">
                <Timestamp value={interaction.occurredAt} format="datetime" />
                {interaction.endedAt && (
                  <>
                    <span>–</span>
                    <Timestamp value={interaction.endedAt} format="time" />
                  </>
                )}
              </span>
            </Property>
            <Property label="Logged by">{interaction.actor.displayName}</Property>
            {/* Most interactions are logged by hand; name the origin only when it is a meeting or message. */}
            {interaction.origin !== "manual" && (
              <Property label="Origin">
                <Tag>{interactionOrigins[interaction.origin].tag}</Tag>
              </Property>
            )}
          </RecordProperties>
        }
      >
        {followUps.enabled && (
          <FollowUps
            entityId={entityId}
            name={interaction.summary}
            kind="contact_interaction"
            canCreate={canEdit}
          />
        )}
        <RecordAttachments entityType="contact_interaction" entityId={entityId} canEdit={canEdit} />
        <RecordDiscussion entityId={entityId} />
        <WorkDiscussions
          entityId={entityId}
          label="Source messages"
          emptyTitle="No source messages"
        />
        <RelatedPanel
          entityId={entityId}
          show="links"
          canEdit={canEdit}
          excludeLinkIds={followUps.ids}
        />
        <RecordActivity entityId={entityId} />
      </RecordDetailLayout>
      {change.value && (
        <InteractionChangeDialog
          change={change.value}
          onClose={change.close}
          onRestoreFocus={change.restoreFocus}
          onDone={() => {
            const deleted = change.value?.action === "delete";
            change.close();
            if (deleted) sheet?.onClose();
          }}
        />
      )}
    </InteractionFrame>
  );
}

function InteractionFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col *:data-[slot=page-header]:shrink-0">
      {children}
    </div>
  );
}
