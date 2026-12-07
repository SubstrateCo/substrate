import { eventTitle, eventWhenLabel } from "@substrate/contracts/calendar/view/days";
import { collapseSharedMeetings } from "@substrate/contracts/calendar/view/shared-meetings";

import { useQuery } from "@tanstack/react-query";

import { View } from "react-native";

import { CalendarColorDot } from "./calendar-color";
import { Tag } from "@/components/agent-work/work-ui";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useNow } from "@/features/agent-work/use-now";
import { calendarQueries } from "@/features/calendar/queries";
import { DetailSection } from "@/features/records/ui/rows";
import { SectionQuery } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { QueryScope } from "@/queries/keys";

/**
 * A contact's meetings from the viewer's connected calendars, as the web contact's "Meetings"
 * section. Hidden while Calendar is off. A meeting opens in the Calendar app.
 */
export function ContactMeetings({
  scope,
  contactEntityId,
  onOpenEvent,
}: {
  scope: QueryScope;
  contactEntityId: string;
  onOpenEvent: (eventId: string) => void;
}) {
  const apps = useWorkspaceApps(scope);
  if (!apps.enabled("calendar")) return null;
  return (
    <ContactMeetingList scope={scope} contactEntityId={contactEntityId} onOpenEvent={onOpenEvent} />
  );
}

function ContactMeetingList({
  scope,
  contactEntityId,
  onOpenEvent,
}: {
  scope: QueryScope;
  contactEntityId: string;
  onOpenEvent: (eventId: string) => void;
}) {
  const query = useQuery(calendarQueries.contactMeetings(scope, contactEntityId));
  const now = useNow(true, 60_000);
  const meetings = query.data ? collapseSharedMeetings(query.data) : [];
  return (
    <DetailSection title="Meetings" count={meetings.length || undefined}>
      <SectionQuery
        pending={query.isPending}
        error={query.data ? null : query.error}
        noun="meetings"
        onRetry={() => void query.refetch()}
        emptyText={
          meetings.length ? null : "No meetings with this contact in your connected calendars"
        }
      >
        {meetings.map((meeting) => {
          const title = eventTitle(meeting.title);
          const cancelled = meeting.status === "cancelled";
          const upcoming = !cancelled && Date.parse(meeting.startsAt) > now;
          return (
            <Pressable
              key={meeting.entityId}
              pressScale={false}
              accessibilityRole="button"
              accessibilityLabel={`${title}, ${eventWhenLabel(meeting, now)}`}
              onPress={() => onOpenEvent(meeting.entityId)}
              className="min-h-12 flex-row items-center gap-2 px-4 py-2 active:bg-row-hover"
            >
              <CalendarColorDot color={meeting.color} />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-sm">
                  {title}
                </Text>
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                  {eventWhenLabel(meeting, now)}
                </Text>
              </View>
              {cancelled ? <Tag label="Cancelled" /> : null}
              {upcoming ? <Tag label="Upcoming" /> : null}
            </Pressable>
          );
        })}
      </SectionQuery>
    </DetailSection>
  );
}
