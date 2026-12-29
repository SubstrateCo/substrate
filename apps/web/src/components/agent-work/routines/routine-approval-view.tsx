import type { AgentRoutineView, AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { PropertyRows, SourceWarning } from "../work-ui";
import { routineControls, type RoutineRowActions } from "./routine-controls";
import { RoutineRunLink } from "./routine-run-link";
import { describeSchedule } from "./schedule";
import { useRoutineDestination } from "./use-routine-destination";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PaneState } from "@/components/feedback/states/pane-state";
import { RecordSection } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useNow } from "@/hooks/timing/use-now";
import { formatTimeZone, formatZonedDateTime } from "@/lib/format/date";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Hand,
  TriangleAlert,
  Unlink,
  type LucideIcon,
} from "lucide-react";

function nextRunLabel(routine: AgentRoutineView, pending: boolean) {
  if (pending) return "Waiting for approval";
  if (!routine.enabled) return "Paused";
  return routine.nextFireAt
    ? formatZonedDateTime(routine.nextFireAt, routine.timezone)
    : "Not scheduled";
}

const approvalBadges = {
  ended: { label: "Ended", tone: "default", Icon: CalendarClock },
  pending: { label: "Needs your approval", tone: "warning", Icon: Hand },
  approved: { label: "Approved", tone: "success", Icon: Check },
} satisfies Record<string, { label: string; tone: TagTone; Icon: LucideIcon }>;

export function RoutineApprovalView({
  routine,
  runs,
  revision,
  loading,
  error,
  onRetry,
  onShowAll,
  ...actions
}: {
  routine?: AgentRoutineView;
  runs: AgentWorkTurnView[];
  revision?: number;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onShowAll?: () => void;
} & RoutineRowActions) {
  const back = onShowAll && (
    <Button type="button" variant="ghost" size="sm" onClick={onShowAll}>
      <ArrowLeft aria-hidden="true" />
      All routines
    </Button>
  );
  if (loading) return <PaneState label="Loading routine approval" />;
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
  return (
    <RoutineDetails
      routine={routine}
      runs={runs}
      revision={revision}
      actions={actions}
      back={back}
    />
  );
}

function RoutineDetails({
  routine,
  runs,
  revision,
  actions,
  back,
}: {
  routine: AgentRoutineView;
  runs: AgentWorkTurnView[];
  revision?: number;
  actions: RoutineRowActions;
  back: React.ReactNode;
}) {
  const now = useNow(true, 60_000);
  const destination = useRoutineDestination(routine);
  const controls = routineControls(routine, now, actions, "detail", destination.available);
  const ended = controls.status === "ended";
  const pending = controls.status === "pending";
  const { label, tone, Icon } = approvalBadges[controls.status];
  return (
    <section aria-label="Routine approval" className="grid min-w-0 gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <Tag tone={tone} icon={<Icon aria-hidden="true" className="size-3" />}>
            {label}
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
        {controls.editDelete}
      </div>
      {revision !== undefined && revision !== routine.revision && (
        <InlineNotice icon={TriangleAlert} tone="warning">
          This approval link is for an older version. Review the current routine below before
          approving.
        </InlineNotice>
      )}
      <RecordSection title="Instructions">
        <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">{routine.prompt}</p>
      </RecordSection>
      <RecordSection title="Schedule">
        <PropertyRows
          rows={[
            ["Frequency", describeSchedule(routine.cron)],
            ["Time zone", formatTimeZone(routine.timezone, routine.nextFireAt ?? undefined)],
            ["Send updates to", destination.label],
            ["Next run", ended ? "Ended" : nextRunLabel(routine, pending)],
            [
              "Ends",
              routine.expiresAt
                ? formatZonedDateTime(routine.expiresAt, routine.timezone)
                : "No deadline",
            ],
            [
              "Runs",
              routine.maxRuns !== null
                ? `${routine.runsStarted} of ${routine.maxRuns} started`
                : `${routine.runsStarted} started · No run limit`,
            ],
            controls.toggle && ["Run on schedule", controls.toggle],
          ]}
        />
      </RecordSection>
      {runs.length > 0 && (
        <RecordSection title="Recent runs">
          <ul className="grid gap-2">
            {runs.map((run) => (
              <li key={run.id}>
                <RoutineRunLink run={run} now={now} />
              </li>
            ))}
          </ul>
        </RecordSection>
      )}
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
          {controls.approve}
        </div>
      </div>
    </section>
  );
}
