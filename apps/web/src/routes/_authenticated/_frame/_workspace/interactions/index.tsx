import { createFileRoute } from "@tanstack/react-router";

import { InteractionsWorkspace } from "@/components/interactions/interactions-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interactions/")({
  validateSearch: z.object({
    section: z
      .enum(["dashboard", "timeline", "people", "companies", "person", "company"])
      .optional()
      .default("dashboard"),
    days: z.enum(["7", "30", "all"]).optional().default("30"),
    loggedBy: z.enum(["me", "anyone"]).optional().default("me"),
    sourceCalendarEntityIds: z.array(z.uuid()).max(50).optional(),
    excludedSourceCalendarEntityIds: z.array(z.uuid()).max(50).optional(),
    profileId: z.uuid().optional(),
    recordId: z.uuid().optional(),
    tab: z.enum(["activity", "map"]).optional(),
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
