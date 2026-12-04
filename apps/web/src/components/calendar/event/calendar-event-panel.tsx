import { useQuery } from "@tanstack/react-query";

import { CalendarEventDetail } from "./calendar-event-detail";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { RecordDetailLoading } from "@/components/records/detail/record-detail-layout";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { eventDate } from "@/lib/calendar/events/days";
import { providerLabels } from "@/lib/calendar/labels";
import { calendarLink } from "@/lib/navigation/record-links";
import { resourceState, type ResourceStatus } from "@/lib/resource-state";
import { calendarEventOptions } from "@/queries/calendar/options";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { ArrowUpRight, Unlink } from "lucide-react";

/**
 * The sheet for one event, opened from the calendar and named in its URL. Keep it mounted so the
 * sheet can finish its exit motion.
 */
export function CalendarEventPanel({
  eventId,
  now,
  onClose,
}: {
  eventId: string | undefined;
  now: number;
  onClose: () => void;
}) {
  return (
    <PageSheet
      open={Boolean(eventId)}
      label="Event"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {eventId && <CalendarEventSheetContent key={eventId} eventId={eventId} now={now} />}
    </PageSheet>
  );
}

export function CalendarEventSheetContent({ eventId, now }: { eventId: string; now: number }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(calendarEventOptions(organizationId, eventId));
  const sectionsPending = useRecordSectionsPending(organizationId, eventId);
  // Lost access redacts the cached event, so its link and provider link go with it.
  const state = resourceState(query);
  const event = state.data;
  if (!event) return <EventPanelBody status={state.status} onRetry={() => void query.refetch()} />;
  if (sectionsPending) return <RecordDetailLoading label="event" />;
  return (
    <CalendarEventDetail
      event={event}
      now={now}
      tools={{
        link: calendarLink(organizationId, event.entityId, eventDate(event)),
        open: event.htmlLink && (
          <ActionTooltip label={`Open in ${providerLabels[event.provider]} Calendar`}>
            <Button variant="ghost" size="icon-sm" asChild>
              <a
                href={event.htmlLink}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open in ${providerLabels[event.provider]} Calendar`}
              >
                <ArrowUpRight aria-hidden="true" />
              </a>
            </Button>
          </ActionTooltip>
        ),
      }}
      notice={
        state.status === "stale" && (
          <StaleNotice
            className="px-4 pt-4"
            title="Couldn’t load this event"
            onRetry={() => void query.refetch()}
          />
        )
      }
    />
  );
}

function EventPanelBody({ status, onRetry }: { status: ResourceStatus; onRetry: () => void }) {
  if (status === "unavailable")
    return (
      <>
        <PageSheetHeader title="Event" />
        <PageSheetBody className="flex flex-col">
          <ContentNotice
            icon={Unlink}
            title="Event unavailable"
            description="This event was removed, or it belongs to a calendar you can’t open."
          />
        </PageSheetBody>
      </>
    );
  if (status === "error")
    return (
      <>
        <PageSheetHeader title="Event" />
        <PageSheetBody className="flex flex-col">
          <ErrorState title="Couldn’t load this event" onRetry={onRetry} />
        </PageSheetBody>
      </>
    );
  return <RecordDetailLoading label="event" />;
}
