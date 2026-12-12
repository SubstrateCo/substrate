import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { SourceWarning } from "../source-warning";
import type { RoutineRowActions } from "./routines";
import { describeSchedule } from "./schedule";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PaneState } from "@/components/feedback/states/pane-state";
import { RowAction } from "@/components/layout/actions/row-actions";
import { Property, PropertyList, RecordSection } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Switch } from "@/components/ui/switch";
import { useNow } from "@/hooks/timing/use-now";
import { needsApproval, routineEnded } from "@/lib/agent-work/routines/groups";
import { formatZonedDateTime } from "@/lib/format/date";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Hand,
  Pencil,
  Trash2,
  TriangleAlert,
  Unlink,
} from "lucide-react";

function nextRunLabel(routine: AgentRoutineView, pending: boolean) {
  if (pending) return "Waiting for approval";
  if (!routine.enabled) return "Paused";
  return routine.nextFireAt
    ? formatZonedDateTime(routine.nextFireAt, routine.timezone)
    : "Not scheduled";
}

export function RoutineApprovalView({
  routine,
  revision,
  loading,
  error,
  onRetry,
  onShowAll,
  ...actions
}: {
  routine?: AgentRoutineView;
  revision?: number;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onShowAll?: () => void;
} & RoutineRowActions) {
  const now = useNow(true, 60_000);
  const back = onShowAll && (
    <Button type="button" variant="ghost" size="sm" onClick={onShowAll}>
      <ArrowLeft aria-hidden="true" />
      All routines
    </Button>
  );
  if (loading) return <PaneState label="Loading routine approval" />;
  // A failed refresh over a loaded routine is the query's toast.
  if (error && !routine)
    return (
      <ErrorState variant="compact" title="Couldn’t load routine approval" onRetry={onRetry} />
    );
  if (!routine)
    return (
      <ContentNotice
        variant="compact"
        icon={Unlink}
        title="Routine approval unavailable"
        description="This routine may have been deleted or you may no longer have access."
        action={back}
      />
    );
  const ended = routineEnded(routine, now);
  const pending = !ended && needsApproval(routine);
  let statusLabel = "Approved";
  let statusTone: TagTone = "success";
  let StatusIcon = Check;
  if (pending) {
    statusLabel = "Needs your approval";
    statusTone = "warning";
    StatusIcon = Hand;
  }
  if (ended) {
    statusLabel = "Ended";
    statusTone = "default";
    StatusIcon = CalendarClock;
  }
  return (
    <section aria-label="Routine approval" className="grid min-w-0 gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <Tag tone={statusTone} icon={<StatusIcon aria-hidden="true" className="size-3" />}>
            {statusLabel}
          </Tag>
          <Heading level={2} variant="record">
            {routine.name}
          </Heading>
          <p className="text-sm text-muted-foreground">
            {pending
              ? "Review what this routine will do and when it will run."
              : "Manage the instructions and schedule for this routine."}
          </p>
        </div>
        <div
          role="group"
          aria-label={`Actions for ${routine.name}`}
          className="flex shrink-0 gap-0.5"
        >
          <RowAction label={`Edit ${routine.name}`} onClick={() => actions.onEdit(routine.id)}>
            <Pencil aria-hidden="true" />
          </RowAction>
          <RowAction
            label={`Delete ${routine.name}`}
            destructive
            onClick={() => actions.onDelete(routine)}
          >
            <Trash2 aria-hidden="true" />
          </RowAction>
        </div>
      </div>
      {revision !== undefined && revision !== routine.revision && (
        <InlineNotice icon={TriangleAlert} tone="warning">
          This approval link is for an older version. Review the current routine below before
          approving.
        </InlineNotice>
      )}
      {!pending && !ended && (
        <InlineNotice icon={Check}>This routine version is already approved.</InlineNotice>
      )}
      <RecordSection title="Instructions">
        <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">{routine.prompt}</p>
      </RecordSection>
      <RecordSection title="Schedule">
        <PropertyList>
          <Property label="Frequency">{describeSchedule(routine.cron)}</Property>
          <Property label="Time zone">{routine.timezone}</Property>
          <Property label="Next run">{ended ? "Ended" : nextRunLabel(routine, pending)}</Property>
          <Property label="Ends">
            {routine.expiresAt
              ? formatZonedDateTime(routine.expiresAt, routine.timezone)
              : "No deadline"}
          </Property>
          <Property label="Runs">
            {routine.maxRuns !== null
              ? `${routine.runsStarted} of ${routine.maxRuns} started`
              : `${routine.runsStarted} started · No run limit`}
          </Property>
          <Property label="Version">Revision {routine.revision}</Property>
          {!pending && !ended && (
            <Property label="Run on schedule">
              <Switch
                aria-label={`Run ${routine.name} on schedule`}
                checked={routine.enabled}
                disabled={actions.togglingId === routine.id}
                onCheckedChange={(enabled) => actions.onEnabledChange(routine, enabled)}
              />
            </Property>
          )}
        </PropertyList>
      </RecordSection>
      <div className="space-y-4">
        {!ended && <SourceWarning source="schedule" />}
        {pending && (
          <p className="text-sm text-muted-foreground">
            {routine.enabled
              ? "Approving allows scheduled runs when your settings permit them."
              : "Approving saves this version. The routine stays paused until you turn it on."}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {back}
          {pending && (
            <PendingButton
              type="button"
              size="sm"
              aria-label={`Approve ${routine.name}`}
              disabled={!!actions.approvingId}
              pending={actions.approvingId === routine.id}
              onClick={() => actions.onApprove(routine)}
            >
              <Check aria-hidden="true" />
              Approve routine
            </PendingButton>
          )}
        </div>
      </div>
    </section>
  );
}
