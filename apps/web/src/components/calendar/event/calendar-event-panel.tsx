import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useId } from "react";

import { CalendarColorDot } from "../calendar-color";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import {
  Property,
  PropertyList,
  RecordSection,
  recordRows,
} from "@/components/layout/record-section";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { DomainLink } from "@/components/links/domain-link";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import { PersonAvatar } from "@/components/people/person-avatar";
import { RecordActivity } from "@/components/records/activity/record-activity";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordSummary,
} from "@/components/records/detail/record-detail-layout";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { plainTextDescription } from "@/lib/calendar/description";
import { eventSpan, eventTitle, eventWhenLabel } from "@/lib/calendar/events/days";
import {
  attendeeRoleLabel,
  meetingOutcomeSummary,
  providerLabels,
  sortAttendees,
} from "@/lib/calendar/labels";
import { formatDayLabel, formatTime, formatTimeZone, localTimeZone } from "@/lib/format/date";
import { calendarSettingsLink, contactLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { calendarEventOptions } from "@/queries/calendar/options";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { cn } from "cn";
import { ArrowUpRight, CircleCheck, CircleSlash, Clock, Hourglass, MapPin } from "lucide-react";

const outcomeIcons = {
  upcoming: Clock,
  pending: Hourglass,
  recorded: CircleCheck,
  skipped: CircleSlash,
};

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
  const sectionsPending = useRecordSectionsPending(organizationId, eventId, true, true, {
    discussion: true,
  });
  const outcomeId = useId();
  const guestsId = useId();
  const state = resourceState(query);
  if (state.status === "loading" || (state.data && sectionsPending))
    return <RecordDetailLoading label="event" />;
  const content = (
    <ResourceBoundary
      state={state}
      name="event"
      unavailableDescription="This event was removed, or it belongs to a calendar you can’t open."
      onRetry={() => void query.refetch()}
    >
      {(event) => {
        const zone = localTimeZone();
        const { start, end } = eventSpan(event);
        const description = plainTextDescription(event.description);
        const cancelled = event.status === "cancelled";
        const outcomeSummary = meetingOutcomeSummary(event.outcome, event.kind);
        const OutcomeIcon = outcomeIcons[event.outcome.state];
        return (
          <RecordDetailLayout
            panel="calendar_event"
            tools={{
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
                  {event.kind === "from_gmail" && (
                    <span className="shrink-0">· Added by Gmail</span>
                  )}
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
                  <div className="w-full space-y-2">
                    {event.allDay ? (
                      <p>{eventWhenLabel(event, now)}</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            ["Start", start],
                            ["End", end],
                          ] as const
                        ).map(([label, date]) => (
                          <div key={label} className="rounded-lg bg-inset p-2">
                            <p className="text-xs text-muted-foreground">{label}</p>
                            <p className="font-medium tabular-nums">{formatTime(date)}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatDayLabel(date, now)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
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
                    <MessageMarkdown body={event.location} linkPreviews={false} />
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
            <RecordSection aria-labelledby={`${outcomeId}-title`} title="Interactions">
              <div className="space-y-3 rounded-lg border bg-card p-3">
                <div className="flex items-start gap-2.5">
                  <OutcomeIcon
                    aria-hidden
                    className={cn(
                      "mt-0.5 size-4 shrink-0 text-muted-foreground",
                      event.outcome.state === "recorded" && "text-success",
                    )}
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p id={`${outcomeId}-title`} className="text-sm font-medium">
                      {outcomeSummary.title}
                    </p>
                    <p className="text-sm text-muted-foreground">{outcomeSummary.description}</p>
                    {event.outcome.state === "skipped" &&
                      event.outcome.reason === "before_interactions_from" && (
                        <Link
                          {...calendarSettingsLink(organizationId)}
                          className="text-sm underline underline-offset-4"
                        >
                          Include the past year in Calendar settings
                        </Link>
                      )}
                  </div>
                </div>
                {event.interactions.length > 0 && (
                  <ul aria-label="Recorded interactions" className="divide-y border-t">
                    {event.interactions.map((interaction) => (
                      <li
                        key={interaction.entityId}
                        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm last:pb-0"
                      >
                        <Link
                          {...contactLink(organizationId, interaction.contactEntityId)}
                          className="min-w-0 truncate font-medium underline-offset-4 hover:underline"
                        >
                          {interaction.contactName}
                        </Link>
                        <RecordOverlayLink
                          entityId={interaction.entityId}
                          className="shrink-0 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        >
                          Open interaction
                        </RecordOverlayLink>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </RecordSection>
            {event.attendees.length > 0 && (
              <PanelSection
                id="guests"
                aria-labelledby={`${guestsId}-title`}
                title={<span id={`${guestsId}-title`}>Guests</span>}
                count={event.attendees.length}
              >
                <ul className={recordRows}>
                  {sortAttendees(event.attendees).map((attendee) => {
                    const name =
                      attendee.contact?.displayName ?? attendee.displayName ?? attendee.email;
                    const declined = attendee.role === "declined";
                    return (
                      <Item key={attendee.email} asChild size="xs">
                        <li className="@container">
                          <ItemMedia>
                            {attendee.role === "resource" ? (
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                                <MapPin aria-hidden className="size-3.5" />
                              </span>
                            ) : (
                              <PersonAvatar name={name} />
                            )}
                          </ItemMedia>
                          <div className="min-w-0 flex-1 wrap-anywhere">
                            <ItemContent>
                              <div className="flex min-w-0">
                                <ItemTitle>
                                  {attendee.role === "contact" && attendee.contact ? (
                                    <Link
                                      {...contactLink(organizationId, attendee.contact.entityId)}
                                      className="truncate underline-offset-4 hover:underline"
                                    >
                                      {name}
                                    </Link>
                                  ) : (
                                    <span
                                      className={cn(
                                        "truncate",
                                        declined && "text-muted-foreground line-through",
                                      )}
                                    >
                                      {name}
                                    </span>
                                  )}
                                </ItemTitle>
                              </div>
                              {name !== attendee.email && (
                                <ItemDescription>{attendee.email}</ItemDescription>
                              )}
                            </ItemContent>
                          </div>
                          <div className="flex justify-end @max-[24rem]:ml-8 @max-[24rem]:basis-full @max-[24rem]:justify-start">
                            <ItemActions>
                              <div className="flex flex-wrap items-center justify-end gap-2 @max-[24rem]:justify-start">
                                {attendee.isOrganizer && <Tag>Organizer</Tag>}
                                {attendee.isOptional && !declined && <Tag>Optional</Tag>}
                                <Tag>{attendeeRoleLabel(attendee.role, event.outcome.state)}</Tag>
                              </div>
                            </ItemActions>
                          </div>
                        </li>
                      </Item>
                    );
                  })}
                </ul>
              </PanelSection>
            )}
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
      }}
    </ResourceBoundary>
  );
  if (state.data) return content;
  return (
    <>
      <PageSheetHeader title="Event" />
      <PageSheetBody>{content}</PageSheetBody>
    </>
  );
}
