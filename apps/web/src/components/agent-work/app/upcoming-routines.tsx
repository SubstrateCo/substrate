import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";

import { describeSchedule } from "../routines/schedule";
import { AttentionAgentAvatar } from "../work-ui";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SettingsSection } from "@/components/layout/settings-section";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { groupRoutines, needsApproval, routineEnded } from "@/lib/agent-work/routines/groups";
import { formatDateTime, formatZonedDateTime } from "@/lib/format/date";
import { ArrowRight, Hand, Repeat } from "lucide-react";

export function UpcomingRoutines({
  routines,
  agents,
  now,
  onManage,
}: {
  routines: AgentRoutineView[];
  agents: Pick<AgentConfiguration, "id" | "name" | "avatar">[];
  now: number;
  onManage: (agentId: string) => void;
}) {
  const upcoming = groupRoutines(routines, { now, filter: "active" }).flatMap(
    (group) => group.routines,
  );
  const pending = routines.filter(
    (routine) => !routineEnded(routine, now) && needsApproval(routine),
  );
  const agentFor = (routine: AgentRoutineView) =>
    agents.find((agent) => agent.id === routine.userAgentId);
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
            <ul className="grid gap-2">
              {pending.map((routine) => (
                <li key={routine.id} className="relative">
                  <Item size="xs">
                    <ItemMedia>
                      <Hand aria-hidden className="size-4 text-warning" />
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
                        {agentFor(routine)?.name ?? "Agent"} · Review before it can run
                      </ItemDescription>
                    </ItemContent>
                  </Item>
                </li>
              ))}
            </ul>
          </SettingsSection>
        )}
        {upcoming.length ? (
          <ul className="grid divide-y">
            {upcoming.map((routine) => {
              const agent = agentFor(routine);
              return (
                <li key={routine.id} className="relative">
                  <Item size="xs">
                    <ItemMedia>
                      <AttentionAgentAvatar
                        name={agent?.name ?? "Agent"}
                        avatar={agent?.avatar ?? null}
                      />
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
                      <ItemDescription>{agent?.name ?? "Agent"}</ItemDescription>
                      <p
                        className="mt-2 text-sm"
                        title={
                          routine.nextFireAt
                            ? formatZonedDateTime(routine.nextFireAt, routine.timezone)
                            : undefined
                        }
                      >
                        {routine.nextFireAt
                          ? formatDateTime(routine.nextFireAt)
                          : "Not scheduled yet"}
                      </p>
                      <ItemDescription>
                        {describeSchedule(routine.cron)} · {routine.timezone}
                      </ItemDescription>
                    </ItemContent>
                    <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  </Item>
                </li>
              );
            })}
          </ul>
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
