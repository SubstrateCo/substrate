import type { InteractionSourceEvent } from "@substrate/contracts/calendar";

import { Fragment } from "react";

import { InteractionRecordLink, ParticipantLinks } from "../interaction-link";
import { interactionOrigins, interactionTypes, type InteractionRow } from "../interaction-types";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import { Tag } from "@/components/feedback/badges/tag";
import { Timestamp } from "@/components/time/timestamp";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { cn } from "cn";

/** One interaction in the timeline, under its month heading when it starts a month. */
export function InteractionTimelineRow({
  row,
  source,
  month,
  first,
}: {
  row: InteractionRow;
  source: InteractionSourceEvent | undefined;
  month: string | undefined;
  first: boolean;
}) {
  const { icon: Icon, label, textClass } = interactionTypes[row.kind];
  const minutes = row.endedAt
    ? Math.round((Date.parse(row.endedAt) - Date.parse(row.occurredAt)) / 60000)
    : null;
  const details = [
    <ParticipantLinks
      key="participants"
      participants={row.participants}
      className="font-medium text-foreground underline-offset-4 hover:underline"
    />,
    ...(minutes === null ? [] : [<span key="minutes">{formatMinutes(minutes)}</span>]),
    <span key="actor">Logged by {row.actor.displayName}</span>,
    // A meeting source names itself below, and manual is the default origin.
    ...(source || row.origin === "manual"
      ? []
      : [<Tag key="origin">{interactionOrigins[row.origin].tag}</Tag>]),
  ];
  return (
    <li className={cn(month ? !first && "mt-4" : "border-t")}>
      {month && (
        <div className="px-3 py-2">
          <Heading level={3} variant="label">
            {month}
          </Heading>
        </div>
      )}
      <Item className="items-start">
        <ItemMedia>
          <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
            <Icon aria-hidden className={cn("size-4", textClass)} />
            <span className="sr-only">{label}</span>
          </span>
        </ItemMedia>
        <ItemContent className="min-w-0">
          <div className="flex min-w-0 items-baseline gap-4">
            <InteractionRecordLink
              entityId={row.entityId}
              className="line-clamp-2 min-w-0 flex-1 font-medium wrap-anywhere underline-offset-4 hover:underline"
              aria-label={`Open interaction: ${row.summary}`}
            >
              {row.summary}
            </InteractionRecordLink>
            <Timestamp
              value={row.occurredAt}
              format="datetime"
              className="shrink-0 text-xs text-muted-foreground"
            />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {details.map((detail, index) => (
              <Fragment key={detail.key}>
                {index > 0 && <span aria-hidden>·</span>}
                {detail}
              </Fragment>
            ))}
          </div>
          <MeetingSourceLink source={source} className="max-w-full" />
        </ItemContent>
      </Item>
    </li>
  );
}

function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}
