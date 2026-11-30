import type { CalendarEventDetail as EventDetail } from "@substrate/contracts/calendar";

import type { ComponentProps } from "react";

import { CalendarColorDot } from "../calendar-color";
import { CalendarAttendees } from "./calendar-attendees";
import { CalendarEventOutcome } from "./calendar-event-outcome";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { Tag } from "@/components/feedback/tag";
import { Property, PropertyList } from "@/components/layout/record-section";
import { RecordActivity } from "@/components/records/record-activity";
import { RecordDetailLayout, RecordSummary } from "@/components/records/record-detail-layout";
import { RelatedPanel } from "@/components/records/related-panel";
import { Button } from "@/components/ui/button";
import { eventSpan, eventTitle, eventWhenLabel } from "@/lib/calendar/days";
import { plainTextDescription } from "@/lib/calendar/description";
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
              <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">{description}</p>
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
              <p className="wrap-anywhere">{event.location}</p>
            </Property>
          )}
          {event.conferenceUrl && (
            <Property label="Meeting">
              <Button size="sm" asChild>
                <a href={event.conferenceUrl} target="_blank" rel="noreferrer">
                  Join
                  <ArrowUpRight aria-hidden />
                </a>
              </Button>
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
