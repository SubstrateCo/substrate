import {
  interactionDirectory,
  interactionDayRanges,
  interactionTimeline,
} from "@substrate/contracts/context/interactions";

import { createFileRoute } from "@tanstack/react-router";

import { interactionLoggedBy } from "@/components/interactions/filters/interaction-filters";
import {
  interactionProfileTabs,
  interactionSections,
} from "@/components/interactions/interaction-types";
import { InteractionsWorkspace } from "@/components/interactions/interactions-workspace";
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
  const {
    section,
    days,
    loggedBy,
    sourceCalendarEntityIds,
    excludedSourceCalendarEntityIds,
    profileId,
    recordId,
    tab,
  } = Route.useSearch();
  return (
    <InteractionsWorkspace
      section={section}
      days={days}
      loggedBy={loggedBy}
      sourceCalendars={{ sourceCalendarEntityIds, excludedSourceCalendarEntityIds }}
      profileId={profileId}
      recordId={recordId}
      tab={tab}
    />
  );
}
