import { useMemo } from "react";

import { InteractionRecordLink } from "../interaction-link";
import {
  emptySources,
  interactionOrigins,
  interactionTypes,
  type InteractionRow,
  type InteractionSources,
} from "../interaction-types";
import { ParticipantLinks } from "../participant-links";
import { participantNames } from "../participant-names";
import { MeetingSourceLink } from "@/components/calendar/meeting-source-link";
import {
  AppTable,
  createAppColumnHelper,
  tableLink,
  type AppTablePagination,
} from "@/components/table";
import { Timestamp } from "@/components/time/timestamp";
import { Activity } from "lucide-react";

const column = createAppColumnHelper<InteractionRow>();

function interactionColumns(sources: InteractionSources) {
  return column.columns([
    column.accessor("occurredAt", {
      header: "Time",
      meta: { width: "fit" },
      cell: ({ row }) => (
        <span className="block truncate text-muted-foreground">
          <Timestamp value={row.original.occurredAt} format="time" />
        </span>
      ),
    }),
    column.accessor((row) => participantNames(row.participants), {
      id: "contacts",
      header: "Contacts",
      meta: { width: "fit" },
      cell: ({ row }) => (
        <span className="block truncate text-muted-foreground">
          <ParticipantLinks
            participants={row.original.participants}
            className="underline-offset-4 hover:underline"
          />
        </span>
      ),
    }),
    column.accessor("summary", {
      header: "Summary",
      meta: { width: "fill" },
      cell: ({ row }) => (
        <div className="w-0 min-w-full">
          <InteractionRecordLink
            entityId={row.original.entityId}
            className={tableLink}
            aria-label={`Open interaction: ${row.original.summary}`}
            title={row.original.summary}
          >
            {row.original.summary}
          </InteractionRecordLink>
          <MeetingSourceLink source={sources[row.original.entityId]} className="flex" />
        </div>
      ),
    }),
    column.accessor((row) => interactionTypes[row.kind].label, {
      id: "kind",
      header: "Type",
      meta: { width: "fit" },
      cell: ({ row }) => {
        const { icon: Icon, label, textClass } = interactionTypes[row.original.kind];
        return (
          <span className="flex min-w-0 items-center gap-1.5" title={label}>
            <Icon aria-hidden className={`size-4 shrink-0 ${textClass}`} />
            <span className="truncate">{label}</span>
          </span>
        );
      },
    }),
    column.accessor((row) => interactionOrigins[row.origin].short, {
      id: "origin",
      header: "Origin",
      meta: { width: "fit", hideBelow: "@3xl" },
      cell: ({ row }) => (
        <span
          className="block truncate text-muted-foreground"
          title={interactionOrigins[row.original.origin].long}
        >
          {interactionOrigins[row.original.origin].short}
        </span>
      ),
    }),
    column.accessor((row) => row.actor.displayName, {
      id: "loggedBy",
      header: "Logged by",
      meta: { width: "fit", hideBelow: "@4xl" },
      cell: ({ getValue }) => (
        <span className="block truncate text-muted-foreground" title={getValue()}>
          {getValue()}
        </span>
      ),
    }),
  ]);
}

export function InteractionTable({
  rows,
  sources = emptySources,
  pagination,
  fetching,
}: {
  rows: InteractionRow[];
  sources?: InteractionSources;
  pagination: AppTablePagination;
  fetching: boolean;
}) {
  const columns = useMemo(() => interactionColumns(sources), [sources]);
  return (
    <AppTable
      name="Day’s interactions"
      columns={columns}
      data={rows}
      getRowId={(row) => row.entityId}
      pagination={pagination}
      fetching={fetching}
      empty={{
        title: "No interactions on this day",
        icon: Activity,
        description: "Select another bar to explore a different day.",
      }}
    />
  );
}
