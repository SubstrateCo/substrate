import {
  interactionDirectory,
  interactionDayRanges,
  interactionTimeline,
} from "@substrate/contracts/context/interactions";

import { createFileRoute } from "@tanstack/react-router";

import {
  interactionLoggedBy,
  interactionProfileTabs,
  interactionSections,
} from "@/components/interactions/interaction-types";
import { InteractionsWorkspace } from "@/components/interactions/interactions-workspace";
import { pick } from "@/routes/-helpers";
import { z } from "zod";

const directory = interactionDirectory.shape;
const timeline = interactionTimeline.shape;

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interactions/")({
  validateSearch: z.object({
    section: z.enum(interactionSections).optional().default("dashboard"),
    days: z.enum(interactionDayRanges).optional().default("30"),
    loggedBy: z.enum(interactionLoggedBy).optional().default("me"),
    sourceCalendarEntityIds: z.array(z.uuid()).max(50).optional(),
    excludedSourceCalendarEntityIds: z.array(z.uuid()).max(50).optional(),
    profileId: z.uuid().optional(),
    recordId: z.uuid().optional(),
    tab: z.enum(interactionProfileTabs).optional(),
    // Search keys share one type across routes, so these names differ from the tasks route's.
    profileScope: timeline.scope,
    search: z.string().max(200).optional(),
    kind: timeline.kind,
    origin: timeline.origin,
    repeat: z.boolean().optional(),
    countOperator: directory.countOperator,
    count: directory.count,
    countUntil: directory.countUntil,
    directorySort: directory.sort,
  }),
  component: InteractionsRoute,
});

function InteractionsRoute() {
  const { sourceCalendarEntityIds, excludedSourceCalendarEntityIds, ...props } = Route.useSearch({
    select: (s) =>
      pick(s, [
        "section",
        "days",
        "loggedBy",
        "sourceCalendarEntityIds",
        "excludedSourceCalendarEntityIds",
        "profileId",
        "recordId",
        "tab",
      ]),
  });
  return (
    <InteractionsWorkspace
      {...props}
      sourceCalendars={{ sourceCalendarEntityIds, excludedSourceCalendarEntityIds }}
    />
  );
}
