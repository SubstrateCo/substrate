import { useQuery } from "@tanstack/react-query";

import { CalendarColorDot } from "../calendar-color";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { IntentLink } from "@/components/layout/intent-link";
import { recordRows } from "@/components/layout/record-section";
import { PanelSection } from "@/components/records/panel/panel-section";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { eventDate, eventTitle, eventWhenLabel } from "@/lib/calendar/events/days";
import { collapseSharedMeetings } from "@/lib/calendar/events/shared-meetings";
import { calendarLink } from "@/lib/navigation/record-links";
import { listPhase } from "@/lib/resource-state";
import { contactMeetingsOptions } from "@/queries/calendar/options";

export function ContactMeetings({ contactEntityId }: { contactEntityId: string }) {
  const apps = useOrganizationApps();
  if (!apps.enabled("calendar")) return null;
  return <ContactMeetingList contactEntityId={contactEntityId} />;
}

function ContactMeetingList({ contactEntityId }: { contactEntityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(contactMeetingsOptions(organizationId, contactEntityId));
  const now = useNow(true, 60_000);
  const meetings = query.data && collapseSharedMeetings(query.data);
  const onRetry = () => void query.refetch();
  return (
    <PanelSection
      id="meetings"
      empty={meetings?.length === 0}
      aria-label="Meetings"
      title="Meetings"
      count={meetings?.length || undefined}
    >
      <ListBody
        phase={listPhase({ items: meetings && [...meetings], error: query.error })}
        loading={<LoadingState label="Loading meetings" variant="compact" rows={2} />}
        error={<ErrorState variant="compact" title="Couldn’t load meetings" onRetry={onRetry} />}
        empty={
          <ContentNotice
            variant="inline"
            title="No meetings with this contact in your connected calendars"
          />
        }
      >
        {(rows) => (
          <ul className={recordRows}>
            {rows.map((meeting) => (
              <li key={meeting.entityId}>
                <Item asChild size="xs">
                  <IntentLink
                    intent={{ organizationId, kind: "calendar_event", id: meeting.entityId }}
                    {...calendarLink(organizationId, meeting.entityId, eventDate(meeting))}
                    className="flex-nowrap"
                  >
                    <ItemMedia>
                      <CalendarColorDot color={meeting.color} />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <div className="flex min-w-0">
                        <ItemTitle>
                          <span className="truncate" title={eventTitle(meeting.title)}>
                            {eventTitle(meeting.title)}
                          </span>
                        </ItemTitle>
                      </div>
                      <ItemDescription>{eventWhenLabel(meeting, now)}</ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      {meeting.status === "cancelled" && <Tag>Cancelled</Tag>}
                      {Date.parse(meeting.startsAt) > now && meeting.status !== "cancelled" && (
                        <Tag>Upcoming</Tag>
                      )}
                    </ItemActions>
                  </IntentLink>
                </Item>
              </li>
            ))}
          </ul>
        )}
      </ListBody>
    </PanelSection>
  );
}
