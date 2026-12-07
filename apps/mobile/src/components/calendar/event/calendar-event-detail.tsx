import type { CalendarEventDetail } from "@substrate/contracts/calendar";
import { eventSpan, eventTitle, eventWhenLabel } from "@substrate/contracts/calendar/view/days";
import { plainTextDescription } from "@substrate/contracts/calendar/view/description";
import {
  attendeeRoleLabel,
  meetingOutcomeSummary,
  providerLabels,
  sortAttendees,
} from "@substrate/contracts/calendar/view/labels";
import { formatTimeZone, localTimeZone } from "@substrate/contracts/format/date";

import { useQuery } from "@tanstack/react-query";

import { Linking, ScrollView, View } from "react-native";

import { CalendarColorDot } from "../calendar-color";
import { Markdown } from "@/components/agent-work/requests/proposal-preview";
import { Tag } from "@/components/agent-work/work-ui";
import { CrmActivityLog } from "@/components/crm/crm-activity";
import { RecordAttachments } from "@/components/crm/records/record-attachments";
import { RecordConnections } from "@/components/crm/records/record-connections";
import { RecordDiscussion } from "@/components/crm/records/record-discussion";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useNow } from "@/features/agent-work/use-now";
import { calendarQueries } from "@/features/calendar/queries";
import { isAccessError } from "@/features/records/format";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import type { OnOpenConversation, OnOpenRecord } from "@/features/records/types";
import { DetailHeader } from "@/features/records/ui/layout";
import { DetailSection } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import {
  ArrowUpRight,
  CircleCheck,
  CircleSlash,
  Clock,
  Hourglass,
  MapPin,
  Unlink,
} from "lucide-react-native";

const outcomeIcons = {
  upcoming: Clock,
  pending: Hourglass,
  recorded: CircleCheck,
  skipped: CircleSlash,
};

function openExternal(url: string, failure: string) {
  const feedback = captureToast();
  void Linking.openURL(url).catch(() => feedback.error(failure));
}

/** One event as a pushed screen: what the web shows in its event sheet. */
export function CalendarEventScreen({
  scope,
  eventId,
  onClose,
  onOpenRecord,
  onOpenConversation,
  onOpenSettings,
}: {
  scope: QueryScope;
  eventId: string;
  onClose: () => void;
  onOpenRecord: OnOpenRecord;
  onOpenConversation: OnOpenConversation;
  onOpenSettings: () => void;
}) {
  const query = useQuery(calendarQueries.event(scope, eventId));
  if (!query.data)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader
          kind="Event"
          title={query.isPending ? "Loading…" : "Event"}
          onClose={onClose}
        />
        {query.isPending ? <LoadingRows label="Loading event" /> : null}
        {query.error && !isAccessError(query.error) ? (
          <ErrorState error={query.error} noun="this event" onRetry={() => void query.refetch()} />
        ) : null}
        {query.error && isAccessError(query.error) ? (
          <EmptyState
            icon={Unlink}
            title="Event unavailable"
            description="This event was removed, or it belongs to a calendar you can’t open."
          />
        ) : null}
      </View>
    );
  return (
    <EventContent
      scope={scope}
      event={query.data}
      onClose={onClose}
      onOpenRecord={onOpenRecord}
      onOpenConversation={onOpenConversation}
      onOpenSettings={onOpenSettings}
    />
  );
}

function EventContent({
  scope,
  event,
  onClose,
  onOpenRecord,
  onOpenConversation,
  onOpenSettings,
}: {
  scope: QueryScope;
  event: CalendarEventDetail;
  onClose: () => void;
  onOpenRecord: OnOpenRecord;
  onOpenConversation: OnOpenConversation;
  onOpenSettings: () => void;
}) {
  const now = useNow(true, 60_000);
  const zone = localTimeZone();
  const start = eventSpan(event).start;
  const description = plainTextDescription(event.description);
  const cancelled = event.status === "cancelled";
  const outcome = meetingOutcomeSummary(event.outcome, event.kind);
  const OutcomeIcon = outcomeIcons[event.outcome.state];
  const provider = `Open in ${providerLabels[event.provider]} Calendar`;
  const htmlLink = event.htmlLink;
  return (
    <View className="flex-1 bg-surface" testID="calendar-event">
      <DetailHeader
        kind="Event"
        title={eventTitle(event.title)}
        onClose={onClose}
        trailing={
          htmlLink ? (
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={provider}
              onPress={() =>
                openExternal(htmlLink, `Couldn't open ${providerLabels[event.provider]} Calendar.`)
              }
            >
              <Icon as={ArrowUpRight} className="size-5 text-foreground" />
            </Button>
          ) : null
        }
        actions={[
          ...recordLinkActions(scope.organizationId, {
            kind: "calendar_event",
            id: event.entityId,
          }),
          ...(htmlLink
            ? [
                {
                  label: provider,
                  onPress: () =>
                    openExternal(
                      htmlLink,
                      `Couldn't open ${providerLabels[event.provider]} Calendar.`,
                    ),
                },
              ]
            : []),
        ]}
      />
      <ScrollView contentContainerClassName="pb-10">
        <View className="gap-2 px-4 pb-2 pt-4">
          <Text
            className={cn(
              "text-xl font-semibold",
              cancelled && "text-muted-foreground line-through",
            )}
          >
            {eventTitle(event.title)}
          </Text>
          <View className="flex-row items-center gap-2">
            <CalendarColorDot color={event.color} />
            <Text numberOfLines={1} className="shrink text-xs text-muted-foreground">
              {event.calendarName}
            </Text>
            {event.kind === "from_gmail" ? (
              <Text className="text-xs text-muted-foreground">· Added by Gmail</Text>
            ) : null}
          </View>
          {cancelled || event.status === "tentative" ? (
            <Tag label={cancelled ? "Cancelled" : "Tentative"} />
          ) : null}
          {description ? <Markdown body={description} /> : null}
        </View>
        <View className="gap-3 px-4 py-3">
          <EventProperty label="When">
            <Text className="text-sm">{eventWhenLabel(event, now)}</Text>
            {!event.allDay ? (
              <Text className="text-xs text-muted-foreground">
                {`Times in ${formatTimeZone(zone, start)}`}
                {event.timeZone && event.timeZone !== zone
                  ? ` · Event time zone ${formatTimeZone(event.timeZone, start)}`
                  : ""}
              </Text>
            ) : null}
          </EventProperty>
          {event.location ? (
            <EventProperty label="Location">
              <Markdown body={event.location} />
            </EventProperty>
          ) : null}
          {event.conferenceUrl ? (
            <EventProperty label="Meeting">
              <Pressable
                accessibilityRole="link"
                accessibilityHint={event.conferenceUrl}
                onPress={() =>
                  openExternal(event.conferenceUrl!, "Couldn't open the meeting link.")
                }
                className="flex-row items-center gap-1 self-start"
              >
                <Text className="text-sm text-primary">Join meeting</Text>
                <Icon as={ArrowUpRight} className="size-4 text-primary" />
              </Pressable>
            </EventProperty>
          ) : null}
        </View>
        <DetailSection title="Interactions">
          <View className="m-4 gap-3 rounded-lg border border-border bg-card p-3">
            <View className="flex-row items-start gap-2.5">
              <Icon
                as={OutcomeIcon}
                className={cn(
                  "mt-0.5 size-4",
                  event.outcome.state === "recorded" ? "text-success" : "text-muted-foreground",
                )}
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-medium">{outcome.title}</Text>
                <Text className="text-sm text-muted-foreground">{outcome.description}</Text>
                {event.outcome.state === "skipped" &&
                event.outcome.reason === "before_interactions_from" ? (
                  <Pressable
                    accessibilityRole="link"
                    onPress={onOpenSettings}
                    className="self-start"
                  >
                    <Text className="text-sm text-foreground underline">
                      Include the past year in Calendar settings
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
            {event.interactions.length ? (
              <View accessibilityLabel="Recorded interactions" className="border-t border-border">
                {event.interactions.map((interaction, index) => (
                  <View
                    key={interaction.entityId}
                    className={cn(
                      "flex-row flex-wrap items-center justify-between gap-x-3 py-1",
                      index > 0 && "border-t border-border",
                    )}
                  >
                    <Pressable
                      accessibilityRole="link"
                      onPress={() =>
                        onOpenRecord({ kind: "contact", id: interaction.contactEntityId })
                      }
                      className="min-h-11 min-w-0 shrink justify-center"
                    >
                      <Text numberOfLines={1} className="text-sm font-medium">
                        {interaction.contactName}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="link"
                      onPress={() =>
                        onOpenRecord({ kind: "interaction", id: interaction.entityId })
                      }
                      className="min-h-11 justify-center"
                    >
                      <Text className="text-xs text-muted-foreground">Open interaction</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </DetailSection>
        {event.attendees.length ? (
          <DetailSection title="Guests" count={event.attendees.length}>
            {sortAttendees(event.attendees).map((attendee) => (
              <Guest
                key={attendee.email}
                attendee={attendee}
                outcome={event.outcome.state}
                onOpenRecord={onOpenRecord}
              />
            ))}
          </DetailSection>
        ) : null}
        <RecordAttachments
          scope={scope}
          target={{ organizationId: scope.organizationId, entityId: event.entityId }}
          editable={event.canEdit}
          noun="event"
        />
        <RecordDiscussion
          scope={scope}
          entityId={event.entityId}
          onOpenConversation={onOpenConversation}
          onOpenRecord={onOpenRecord}
        />
        <RecordConnections
          scope={scope}
          entityId={event.entityId}
          editable={event.canEdit}
          onOpenRecord={onOpenRecord}
        />
        <CrmActivityLog scope={scope} entityId={event.entityId} />
      </ScrollView>
    </View>
  );
}

function EventProperty({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="flex-row gap-2">
      <Text className="w-24 pt-0.5 text-sm text-muted-foreground">{label}</Text>
      <View className="min-w-0 flex-1 gap-0.5">{children}</View>
    </View>
  );
}

function Guest({
  attendee,
  outcome,
  onOpenRecord,
}: {
  attendee: CalendarEventDetail["attendees"][number];
  outcome: CalendarEventDetail["outcome"]["state"];
  onOpenRecord: OnOpenRecord;
}) {
  const name = attendee.contact?.displayName ?? attendee.displayName ?? attendee.email;
  const declined = attendee.role === "declined";
  const contact = attendee.role === "contact" ? attendee.contact : null;
  const body = (
    <>
      {attendee.role === "resource" ? (
        <View className="size-6 items-center justify-center rounded-md bg-muted">
          <Icon as={MapPin} className="size-3.5 text-muted-foreground" />
        </View>
      ) : (
        <PersonAvatar name={name} size="sm" />
      )}
      <View className="min-w-0 flex-1 gap-1">
        <Text
          numberOfLines={1}
          className={cn(
            "text-sm",
            contact && "underline",
            declined && "text-muted-foreground line-through",
          )}
        >
          {name}
        </Text>
        {name !== attendee.email ? (
          <Text className="text-xs text-muted-foreground">{attendee.email}</Text>
        ) : null}
        <View className="flex-row flex-wrap gap-1">
          {attendee.isOrganizer ? <Tag label="Organizer" /> : null}
          {attendee.isOptional && !declined ? <Tag label="Optional" /> : null}
          <Tag label={attendeeRoleLabel(attendee.role, outcome)} />
        </View>
      </View>
    </>
  );
  const className = "flex-row items-start gap-2 px-4 py-2";
  if (!contact) return <View className={className}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={name}
      onPress={() => onOpenRecord({ kind: "contact", id: contact.entityId })}
      className={className}
    >
      {body}
    </Pressable>
  );
}
