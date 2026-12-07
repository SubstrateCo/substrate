import { entityCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { CalendarSource, openCalendarConnection } from "./calendar-source";
import { InteractionEditForm } from "./interaction-form";
import { durationLabel, interactionIcons, originLabels } from "./interaction-row";
import { FollowUps } from "@/components/crm/follow-ups";
import { RecordAttachments } from "@/components/crm/records/record-attachments";
import { RecordConnections } from "@/components/crm/records/record-connections";
import { RecordDiscussion } from "@/components/crm/records/record-discussion";
import { RecordDiscussions } from "@/components/crm/records/record-discussions";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { formatDateTime, interactionKindLabels } from "@/features/records/format";
import { recordQueries, useInteractionWrite, useRecordScope } from "@/features/records/queries";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import { type OnOpenConversation, type OnOpenRecord } from "@/features/records/types";
import { DetailHeader } from "@/features/records/ui/layout";
import { DetailSection, Property, Row } from "@/features/records/ui/rows";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows, MutationError } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { Link2, MessagesSquare } from "lucide-react-native";

export function InteractionDetailView({
  organizationId,
  interactionId,
  onOpenRecord,
  onOpenConversation,
  onClose,
}: {
  organizationId: string;
  interactionId: string;
  onOpenRecord: OnOpenRecord;
  onOpenConversation?: OnOpenConversation;
  onClose?: () => void;
}) {
  const scope = useRecordScope(organizationId);
  const query = useQuery(recordQueries.interaction(scope, interactionId));
  const pull = usePullRefresh(query.refetch);
  const write = useInteractionWrite(scope);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (query.isPending)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Interaction" title="Loading…" icon={MessagesSquare} onClose={onClose} />
        <LoadingRows label="Loading interaction" />
      </View>
    );
  if (query.isError)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader
          kind="Interaction"
          title="Interaction"
          icon={MessagesSquare}
          onClose={onClose}
        />
        <ErrorState
          error={query.error}
          noun="this interaction"
          onRetry={() => void query.refetch()}
        />
      </View>
    );

  const { interaction, level, links, source } = query.data;
  const calendarLinks = links.filter((link) => link.entityType === "calendar_event");
  const editable = entityCapabilities({ level, archived: false }).canEdit;
  const names = interaction.participants.map((participant) => participant.name).join(", ");
  const duration = durationLabel(interaction.occurredAt, interaction.endedAt);
  const kind = interactionKindLabels[interaction.kind];

  return (
    <View className="flex-1 bg-surface" testID="interaction-detail">
      <DetailHeader
        kind={names ? `${kind} · ${names}` : kind}
        title={interaction.summary.split("\n")[0] ?? kind}
        icon={interactionIcons[interaction.kind]}
        onClose={onClose}
        onEdit={editable ? () => setEditing(true) : undefined}
        actions={[
          ...recordLinkActions(organizationId, { kind: "interaction", id: interactionId }),
          ...(interaction.canDelete
            ? [{ label: "Delete interaction", destructive: true, onPress: () => setDeleting(true) }]
            : []),
        ]}
      />
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
        }
      >
        {write.error && !editing && !deleting ? (
          <View className="px-4 pt-2">
            <MutationError error={write.error} />
          </View>
        ) : null}
        <View className="mt-2 border-t border-border">
          {interaction.participants.map((participant) => (
            <Property
              key={participant.contactEntityId}
              label={participant.role === "organizer" ? "Organizer" : "Contact"}
              value={participant.name}
              onPress={() => onOpenRecord({ kind: "contact", id: participant.contactEntityId })}
            />
          ))}
          <Property label="Type" value={kind} />
          <Property label="When" value={formatDateTime(interaction.occurredAt)} />
          {duration ? <Property label="Duration" value={duration} /> : null}
          <Property label="Source" value={originLabels[interaction.origin]} />
          <Property label="Recorded by" value={interaction.actor.displayName} />
          {source && onOpenConversation ? (
            <Row
              title="Open source message"
              leading={<Icon as={MessagesSquare} className="size-4 text-muted-foreground" />}
              chevron
              onPress={() => onOpenConversation(source.conversationId, source.messageId)}
            />
          ) : null}
        </View>
        <DetailSection title="Summary">
          <Text className="px-4 py-3 text-sm" selectable>
            {interaction.summary}
          </Text>
        </DetailSection>
        {interaction.origin === "calendar_event" ? (
          <CalendarSource scope={scope} interactionId={interactionId} />
        ) : null}
        <RecordConnections
          scope={scope}
          entityId={interactionId}
          structure={false}
          editable={editable}
          onOpenRecord={onOpenRecord}
        />
        {interaction.origin !== "calendar_event" && calendarLinks.length > 0 ? (
          <DetailSection title="Source connections">
            {calendarLinks.map((link) => (
              <Row
                key={link.entityId}
                title={link.title}
                subtitle="Calendar event"
                leading={<Icon as={Link2} className="size-4 text-muted-foreground" />}
                chevron
                onPress={() => openCalendarConnection(link.entityId)}
              />
            ))}
          </DetailSection>
        ) : null}
        <FollowUps
          scope={scope}
          entityId={interactionId}
          canCreate={editable}
          onOpenRecord={onOpenRecord}
        />
        <RecordAttachments
          scope={scope}
          target={{ organizationId: scope.organizationId, entityId: interactionId }}
          editable={editable}
          noun="interaction"
        />
        <RecordDiscussion
          scope={scope}
          entityId={interactionId}
          onOpenConversation={onOpenConversation}
          onOpenRecord={onOpenRecord}
        />
        <RecordDiscussions
          scope={scope}
          entityId={interactionId}
          label="Source messages"
          emptyTitle="No source messages"
          onOpenConversation={onOpenConversation}
        />
        <View className="h-10" />
      </ScrollView>

      {editing ? (
        <InteractionEditForm
          scope={scope}
          interaction={interaction}
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setEditing(false);
          }}
          onSubmit={(change) =>
            write.mutate(
              { action: "updateInteraction", entityId: interactionId, ...change },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      ) : null}
      {deleting ? (
        <ConfirmSheet
          title="Delete this interaction?"
          description="It's removed from the contact's history for everyone. You can't undo this."
          confirmLabel="Delete"
          destructive
          pending={write.isPending}
          error={write.error}
          onCancel={() => setDeleting(false)}
          onConfirm={() =>
            write.mutate(
              { action: "deleteInteraction", entityId: interactionId },
              {
                onSuccess: () => {
                  setDeleting(false);
                  onClose?.();
                },
              },
            )
          }
        />
      ) : null}
    </View>
  );
}
