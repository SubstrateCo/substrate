import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";

import { describeSchedule } from "../routines/schedule";
import { AttentionAgentAvatar } from "../work-ui";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SettingsSection } from "@/components/layout/settings-section";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { needsApproval } from "@/lib/agent-work/routines/groups";
import { formatDateTime, formatZonedDateTime } from "@/lib/format/date";
import { ArrowRight, Hand, Repeat } from "lucide-react";

export function UpcomingRoutines({
  upcoming,
  pending,
  agents,
  onManage,
}: {
  upcoming: AgentRoutineView[];
  pending: AgentRoutineView[];
  agents: Pick<AgentConfiguration, "id" | "name" | "avatar">[];
  onManage: (agentId: string) => void;
}) {
  const scheduleRow = (routine: AgentRoutineView) => {
    const agent = agents.find((agent) => agent.id === routine.userAgentId);
    const name = agent?.name ?? "Agent";
    const approval = needsApproval(routine);
    const { nextFireAt, timezone } = routine;
    return (
      <li key={routine.id} className="relative">
        <Item size="xs">
          <ItemMedia>
            {approval ? (
              <Hand aria-hidden className="size-4 text-warning" />
            ) : (
              <AttentionAgentAvatar name={name} avatar={agent?.avatar ?? null} />
            )}
          </ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle>
              <Pressable
                focus="stretched"
                className="text-left"
                onClick={() => onManage(routine.userAgentId)}
              >
                {routine.name}
              </Pressable>
            </ItemTitle>
            <ItemDescription>
              {name}
              {approval && " · Review before it can run"}
            </ItemDescription>
            {!approval && (
              <>
                <p
                  className="mt-2 text-sm"
                  title={nextFireAt ? formatZonedDateTime(nextFireAt, timezone) : undefined}
                >
                  {nextFireAt ? formatDateTime(nextFireAt) : "Not scheduled yet"}
                </p>
                <ItemDescription>
                  {describeSchedule(routine.cron)} · {timezone}
                </ItemDescription>
              </>
            )}
          </ItemContent>
          {!approval && (
            <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
        </Item>
      </li>
    );
  };
  return (
    <aside aria-label="Upcoming routines" className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <header className="flex shrink-0 items-center justify-between gap-2">
        <Heading level={2} variant="section">
          Up next
        </Heading>
        <span className="text-xs text-muted-foreground tabular-nums">
          {upcoming.length} scheduled
        </span>
      </header>
      <section
        aria-label="Upcoming schedules"
        tabIndex={0}
        className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain"
      >
        {pending.length > 0 && (
          <SettingsSection title={`Needs approval (${pending.length})`}>
            <ul className="grid gap-2">{pending.map(scheduleRow)}</ul>
          </SettingsSection>
        )}
        {upcoming.length ? (
          <ul className="grid divide-y">{upcoming.map(scheduleRow)}</ul>
        ) : (
          <ContentNotice
            variant="compact"
            icon={Repeat}
            title="No active schedules"
            description="Enable a routine from its agent’s settings."
          />
        )}
      </section>
    </aside>
  );
}
