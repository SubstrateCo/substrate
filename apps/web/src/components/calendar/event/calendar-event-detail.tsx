import type { CalendarEventDetail as EventDetail } from "@substrate/contracts/calendar";

import type { ComponentProps } from "react";

import { CalendarColorDot } from "../calendar-color";
import { CalendarAttendees } from "./calendar-attendees";
import { CalendarEventOutcome } from "./calendar-event-outcome";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { Tag } from "@/components/feedback/badges/tag";
import { Property, PropertyList } from "@/components/layout/record-section";
import { DomainLink } from "@/components/links/domain-link";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import { RecordActivity } from "@/components/records/detail/record-activity";
import {
  RecordDetailLayout,
  RecordSummary,
} from "@/components/records/detail/record-detail-layout";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { plainTextDescription } from "@/lib/calendar/description";
import { eventSpan, eventTitle, eventWhenLabel } from "@/lib/calendar/events/days";
import { formatTimeZone, localTimeZone } from "@/lib/format/date";
import { ArrowUpRight } from "lucide-react";

export function CalendarEventDetail({
  event,
  now,
  tools,
  notice,
}: {
  event: EventDetail;
  now: number;
  tools?: ComponentProps<typeof RecordDetailLayout>["tools"];
  notice?: ComponentProps<typeof RecordDetailLayout>["notice"];
}) {
  const zone = localTimeZone();
  const start = eventSpan(event).start;
  const description = plainTextDescription(event.description);
  const cancelled = event.status === "cancelled";
  return (
    <RecordDetailLayout
      tools={tools}
      notice={notice}
      archived={false}
      name={
        cancelled ? (
          <s className="text-muted-foreground">{eventTitle(event.title)}</s>
        ) : (
          eventTitle(event.title)
        )
      }
      summary={
        <div className="grid gap-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <CalendarColorDot color={event.color} />
            <span className="truncate">{event.calendarName}</span>
            {event.kind === "from_gmail" && <span className="shrink-0">· Added by Gmail</span>}
          </div>
          {(cancelled || event.status === "tentative") && (
            <Tag className="w-fit">{cancelled ? "Cancelled" : "Tentative"}</Tag>
          )}
          {description && (
            <RecordSummary>
              <MessageMarkdown body={description} />
            </RecordSummary>
          )}
        </div>
      }
      properties={
        <PropertyList>
          <Property label="When">
            <div className="space-y-0.5">
              <p>{eventWhenLabel(event, now)}</p>
              {!event.allDay && (
                <p className="text-xs text-muted-foreground">
                  {`Times in ${formatTimeZone(zone, start)}`}
                  {event.timeZone && event.timeZone !== zone
                    ? ` · Event time zone ${formatTimeZone(event.timeZone, start)}`
                    : ""}
                </p>
              )}
            </div>
          </Property>
          {event.location && (
            <Property label="Location">
              <MessageMarkdown body={event.location} />
            </Property>
          )}
          {event.conferenceUrl && (
            <Property label="Meeting">
              <DomainLink href={event.conferenceUrl}>
                Join meeting
                <ArrowUpRight aria-hidden className="ml-1 inline size-4" />
              </DomainLink>
            </Property>
          )}
        </PropertyList>
      }
    >
      <CalendarEventOutcome
        outcome={event.outcome}
        kind={event.kind}
        interactions={event.interactions}
      />
      <CalendarAttendees attendees={event.attendees} outcome={event.outcome.state} />
      <RecordAttachments
        entityType="calendar_event"
        entityId={event.entityId}
        canEdit={event.canEdit}
      />
      <RecordDiscussion entityId={event.entityId} />
      <RelatedPanel entityId={event.entityId} canEdit={event.canEdit} />
      <RecordActivity entityId={event.entityId} />
    </RecordDetailLayout>
  );
}
