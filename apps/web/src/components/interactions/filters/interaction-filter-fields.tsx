import type { InteractionFilterId } from "@substrate/contracts/context/interaction-filters";
import { interactionKinds } from "@substrate/contracts/context/interactions";

import { useQuery } from "@tanstack/react-query";

import { interactionOrigins, interactionTypes } from "../interaction-types";
import type { OptionFilterField } from "@/components/filters";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { calendarSettingsOptions } from "@/queries/calendar/options";
import { CalendarRange, Inbox, MessageSquare, Repeat, Target, UserRound } from "lucide-react";

type Field = OptionFilterField<InteractionFilterId>;

export function periodField({ allTime }: { allTime: boolean }): Field {
  return {
    id: "period",
    label: "Period",
    icon: CalendarRange,
    kind: "option",
    required: true,
    options: [
      { value: "7", label: "Last 7 days" },
      { value: "30", label: "Last 30 days" },
      ...(allTime ? [{ value: "all", label: "All time" }] : []),
    ],
  };
}

export const loggedByField: Field = {
  id: "loggedBy",
  label: "Logged by",
  icon: UserRound,
  kind: "option",
  required: true,
  options: [
    { value: "me", label: "Me" },
    { value: "anyone", label: "Anyone" },
  ],
};

export const typeField: Field = {
  id: "type",
  label: "Type",
  icon: MessageSquare,
  kind: "option",
  options: interactionKinds.map((kind) => {
    const { label, icon: Icon } = interactionTypes[kind];
    return { value: kind, label, icon: <Icon aria-hidden="true" /> };
  }),
};

export function originField({ calendar }: { calendar: boolean }): Field {
  return {
    id: "origin",
    label: "Origin",
    icon: Inbox,
    kind: "option",
    options: [
      { value: "manual", label: interactionOrigins.manual.long },
      { value: "message_publication", label: interactionOrigins.message_publication.long },
      ...(calendar
        ? [{ value: "calendar_event", label: interactionOrigins.calendar_event.long }]
        : []),
    ],
  };
}

export const frequencyField: Field = {
  id: "frequency",
  label: "Frequency",
  icon: Repeat,
  kind: "option",
  options: [{ value: "repeat", label: "2+ interactions" }],
};

export const scopeField: Field = {
  id: "scope",
  label: "Scope",
  icon: Target,
  kind: "option",
  required: true,
  options: [
    { value: "related", label: "Related contacts" },
    { value: "linked", label: "Explicit links" },
  ],
};

export function useSourceCalendarField(): Field[] {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const enabled = apps.enabled("calendar");
  const query = useQuery({ ...calendarSettingsOptions(organizationId), enabled });
  if (!enabled) return [];
  return [
    {
      id: "sourceCalendar",
      label: "Source calendar",
      icon: CalendarRange,
      kind: "option",
      multiple: true,
      operators: ["is", "is not"],
      pluralLabel: "calendars",
      loading: query.isPending,
      error: query.error ? "Couldn’t load calendars" : undefined,
      emptyLabel: "No connected calendars",
      options: [
        ...(query.data?.accounts.flatMap((account) =>
          account.calendars.map((calendar) => ({
            value: calendar.entityId,
            label: calendar.name,
            group: account.email ?? undefined,
          })),
        ) ?? []),
        ...(query.data?.detachedCalendars.map((calendar) => ({
          value: calendar.entityId,
          label: calendar.name,
          group: "Disconnected accounts",
        })) ?? []),
      ],
    },
  ];
}
