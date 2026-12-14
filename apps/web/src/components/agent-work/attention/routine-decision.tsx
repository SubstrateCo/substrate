import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";

import { describeSchedule } from "../routines/schedule";
import { SourceWarning } from "../source-warning";
import { DecisionActions } from "./decision-actions";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Property, PropertyList } from "@/components/layout/record-section";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatZonedDateTime } from "@/lib/format/date";
import { resourceState } from "@/lib/resource-state";
import { useRoutineActions } from "@/queries/agent-work/mutations";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export function RoutineDecision({ routine }: { routine: AgentRoutineView }) {
  const { userId, organizationId } = useWorkspaceScope();
  const { approve } = useRoutineActions(userId, organizationId);
  const destination = useQuery(
    conversationsQueryOptions(organizationId, routine.destination.conversationId),
  );
  const destinationState = resourceState(destination);
  const conversation = destinationState.data?.find(
    (row) => row.id === routine.destination.conversationId,
  );
  let destinationLabel = "A conversation you can’t open";
  if (destination.isPending) destinationLabel = "Loading destination…";
  if (conversation) destinationLabel = conversationName(conversation);
  return (
    <section aria-label="Routine approval" className="grid min-w-0 gap-5">
      <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">{routine.prompt}</p>
      <PropertyList>
        <Property label="Schedule">{describeSchedule(routine.cron)}</Property>
        <Property label="Time zone">{routine.timezone}</Property>
        <Property label="Destination">{destinationLabel}</Property>
        {routine.expiresAt && (
          <Property label="Ends">
            {formatZonedDateTime(routine.expiresAt, routine.timezone)}
          </Property>
        )}
        {routine.maxRuns !== null && (
          <Property label="Runs">
            {routine.runsStarted} of {routine.maxRuns} started
          </Property>
        )}
      </PropertyList>
      <SourceWarning source="schedule" />
      {!routine.enabled && <p className="text-xs text-muted-foreground">Stays paused.</p>}
      <DecisionActions>
        {approve.error && (
          <p role="alert" className="text-sm text-destructive">
            {actionErrorMessage(
              approve.error,
              "Couldn’t approve this routine. Review the current version and try again.",
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <PendingButton
            size="sm"
            touchTarget="coarse"
            pending={approve.isPending}
            disabled={!conversation}
            onClick={() => approve.mutate({ routineId: routine.id, revision: routine.revision })}
          >
            Approve routine
          </PendingButton>
        </div>
      </DecisionActions>
    </section>
  );
}
