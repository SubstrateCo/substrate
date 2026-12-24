import { createFileRoute } from "@tanstack/react-router";

import { interactionSearch } from "@/components/interactions/filters/interaction-search";
import { InteractionsWorkspace } from "@/components/interactions/interactions-workspace";
import { pick } from "@/routes/-helpers";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interactions/")({
  validateSearch: interactionSearch,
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
