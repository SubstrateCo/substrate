import {
  sessionKeys,
  type AgentRoutineView,
  type AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import type { MarketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { optionField, useAutomationCrud } from "../work-hooks";
import { AutomationShell, GroupedSettingsList, SourceWarning } from "../work-ui";
import { routineWriteDraft, type RoutineDraft } from "./editor/routine-draft";
import { RoutineEditor } from "./editor/routine-editor";
import { RoutineApprovalView } from "./routine-approval-view";
import { routineControls, type RoutineRowActions } from "./routine-controls";
import { RoutineRunLink } from "./routine-run-link";
import { describeSchedule } from "./schedule";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { PageToolbar } from "@/components/layout/page-layout";
import { SettingsList } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import type { RoutineFilter, RoutineGroup } from "@/lib/agent-work/routines/groups";
import { routinePage } from "@/lib/agent-work/routines/page";
import {
  formatDateTime,
  formatTime,
  formatTimeZone,
  formatZonedDateTime,
  isSameDay,
  localTimeZone,
} from "@/lib/format/date";
import { agentLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import {
  useApproveRoutine,
  useRoutineActions,
  useUpdateRoutine,
} from "@/queries/agent-work/mutations";
import { routinesOptions, routineOverviewOptions } from "@/queries/agent-work/server";
import { useRealtimeLive } from "@/queries/realtime/health";
import {
  CalendarClock,
  CalendarCheck,
  CirclePause,
  Hand,
  MessageSquare,
  Plus,
  Repeat,
  Search,
} from "lucide-react";
import { toast } from "sonner";

const groupTitles: Record<RoutineGroup, string> = {
  needsYou: "Needs your approval",
  active: "Active",
  paused: "Paused",
  ended: "Ended",
};

const filterOptions = [
  { value: "needsYou", label: "Needs your approval" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "ended", label: "Ended" },
] as const satisfies readonly { value: RoutineFilter; label: string }[];

function nextRunLabel(next: string, now: number) {
  if (isSameDay(next, now)) return `today at ${formatTime(next)}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameDay(next, tomorrow)) return `tomorrow at ${formatTime(next)}`;
  return formatDateTime(next, now);
}

function RoutineRow({
  routine,
  run,
  now,
  actions,
}: {
  routine: AgentRoutineView;
  run?: AgentWorkTurnView;
  now: number;
  actions: RoutineRowActions;
}) {
  const { organizationId } = useWorkspaceScope();
  const controls = routineControls(routine, now, actions, "row");
  const ended = controls.status === "ended";
  const next = controls.status === "approved" && routine.enabled && routine.nextFireAt;
  const deadline = routine.expiresAt && formatZonedDateTime(routine.expiresAt, routine.timezone);
  const pending = controls.status === "pending";
  const Icon = {
    pending: Hand,
    ended: CalendarCheck,
    approved: routine.enabled ? Repeat : CirclePause,
  }[controls.status];
  const target = agentLink(organizationId, routine.userAgentId, {
    view: "routines",
    routineId: routine.id,
  });
  const schedule = describeSchedule(routine.cron, "short");
  const zone = formatTimeZone(routine.timezone, routine.nextFireAt ?? undefined);
  return (
    <Item asChild wrap="never" mediaAlignment="center">
      <li>
        <ItemMedia variant="icon">
          <span
            className={`grid size-9 place-items-center rounded-lg bg-muted ${pending ? "text-warning-text" : "text-muted-foreground"}`}
          >
            <Icon aria-hidden="true" className="size-4" />
          </span>
        </ItemMedia>
        <ItemContent>
          <Link
            {...target}
            className="w-fit max-w-full text-sm font-medium wrap-anywhere hover:underline"
          >
            {routine.name}
          </Link>
          <p className="text-sm text-muted-foreground">
            <ActionTooltip
              label={
                schedule === "Custom schedule"
                  ? `Open for schedule details · ${zone}`
                  : `${describeSchedule(routine.cron)} · ${zone}`
              }
            >
              <span tabIndex={0}>
                {schedule}
                {routine.timezone !== localTimeZone() &&
                  schedule.includes(" at ") &&
                  ` (${routine.timezone.replaceAll("_", " ")})`}
              </span>
            </ActionTooltip>
            {next && (
              <span title={formatZonedDateTime(next, routine.timezone)}>
                {" "}
                · Next run {nextRunLabel(next, now)}
              </span>
            )}
            {deadline && (
              <>
                {" "}
                · {ended ? "Deadline" : "Ends"} {deadline}
              </>
            )}
            {routine.maxRuns !== null && (
              <>
                {" "}
                · {routine.runsStarted} of {routine.maxRuns} runs started
              </>
            )}
          </p>
          {run && <RoutineRunLink run={run} now={now} />}
          {!ended && <SourceWarning source="schedule" />}
        </ItemContent>
        <ItemActions>
          {pending && (
            <Button asChild size="sm" variant="outline">
              <Link {...target} aria-label={`Review ${routine.name}`}>
                Review
              </Link>
            </Button>
          )}
          {controls.toggle && (
            <span className="hidden text-sm text-muted-foreground @md/routines:inline">
              {routine.enabled ? "On" : "Paused"}
            </span>
          )}
          {controls.toggle}
          {controls.editDelete}
        </ItemActions>
      </li>
    </Item>
  );
}

const blank = (): RoutineDraft => ({
  name: "",
  prompt: "",
  cron: "0 9 * * 1-5",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  enabled: true,
});

function routineInitial(
  editing?: AgentRoutineView,
  template?: MarketplaceRoutineDraft,
): RoutineDraft {
  if (editing)
    return {
      name: editing.name,
      prompt: editing.prompt,
      cron: editing.cron,
      timezone: editing.timezone,
      enabled: editing.enabled,
      expiresAt: editing.expiresAt,
      maxRuns: editing.maxRuns,
    };
  if (template)
    return {
      ...blank(),
      name: template.name,
      cron: template.cron,
      enabled: false,
      prompt: `${template.instructions}\n\nSource scope: [Choose sources]`,
    };
  return blank();
}

export function Routines({
  agentId,
  name,
  selectedId,
  selectedRevision,
  onShowAllRoutines,
  templates = [],
  homeDevice = null,
}: {
  agentId: string;
  name: string;
  selectedId?: string;
  selectedRevision?: number;
  onShowAllRoutines?: () => void;
  templates?: readonly MarketplaceRoutineDraft[];
  homeDevice?: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const routines = useQuery(routinesOptions(userId, organizationId, agentId));
  const actions = useRoutineActions(userId, organizationId);
  const approve = useApproveRoutine(
    userId,
    organizationId,
    "We couldn't approve this routine. It may have changed; check it and try again.",
  );
  const toggle = useUpdateRoutine(
    userId,
    organizationId,
    "We couldn’t change this routine. Try again.",
  );
  const askAgent = useAgentAction();
  const now = useNow(true, 60_000);
  const [scopeError, setScopeError] = useState<string>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RoutineFilter>("all");
  const [pageIndex, setPageIndex] = useState(0);
  const crud = useAutomationCrud<AgentRoutineView>(actions, "Routine", () =>
    setScopeError(undefined),
  );
  const list = resourceState(routines).data ?? [];
  const live = useRealtimeLive(organizationId);
  const activity = useInfiniteQuery(
    routineOverviewOptions(userId, organizationId, list.length ? [agentId] : [], undefined, live),
  );
  const recent = resourceState(activity).data?.pages[0]?.[0]?.activity;
  const runs = new Map<string, AgentWorkTurnView[]>();
  if (recent) {
    const turns = [...recent.currentTurns, ...recent.turns].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    for (const turn of turns) {
      if (!turn.placeVisible || turn.userAgentId !== agentId || !turn.sessionKey) continue;
      const previous = runs.get(turn.sessionKey);
      if (previous) previous.push(turn);
      else runs.set(turn.sessionKey, [turn]);
    }
  }
  const runsFor = (routine: AgentRoutineView) =>
    runs.get(sessionKeys.routine(routine.id, routine.revision)) ?? [];
  const showSearch = list.length > 4 || !!query || filter !== "all";
  const editing = list.find((routine) => routine.id === crud.editor.value);
  const editingId =
    crud.editor.value !== "new" && !crud.editor.value?.startsWith("template:")
      ? crud.editor.value
      : undefined;
  const missingTarget = !!editingId && !editing;
  const template = templates.find((entry) => `template:${entry.id}` === crud.editor.value);
  const selected = selectedId ? list.find((routine) => routine.id === selectedId) : undefined;
  const page = routinePage(list, { now, query, filter, pageIndex });
  const rowActions: RoutineRowActions = {
    onEdit: (routine) => crud.editor.open(routine.id),
    onAskAgent: (routine) =>
      askAgent(
        {
          ownAgentId: routine.userAgentId,
          body: `Update your routine ${JSON.stringify(routine.name)} (routine ID: ${routine.id}). Keep other settings unchanged. Changes: `,
        },
        () => crud.editor.open(routine.id),
      ),
    onDelete: crud.deletion.open,
    approvingId: approve.isPending ? approve.variables.routineId : undefined,
    onApprove: (routine) =>
      approve.mutate(
        { routineId: routine.id, revision: routine.revision },
        { onSuccess: () => toast.success(`${routine.name} approved.`) },
      ),
    togglingId: toggle.isPending ? toggle.variables.routineId : undefined,
    onEnabledChange: (routine, enabled) =>
      toggle.mutate(
        { routineId: routine.id, changes: { enabled } },
        { onSuccess: () => toast.success(`${routine.name} ${enabled ? "turned on" : "paused"}.`) },
      ),
  };
  const addButton = (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() =>
          askAgent(
            {
              ownAgentId: agentId,
              body: `Create a routine for me. Schedule and time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}), instructions and report destination: `,
            },
            () => crud.editor.open("new"),
          )
        }
      >
        <MessageSquare aria-hidden /> Create with agent
      </Button>
      <Button type="button" size="sm" onClick={() => crud.editor.open("new")}>
        <Plus aria-hidden="true" />
        New routine
      </Button>
    </>
  );
  const save = (draft: RoutineDraft) => {
    if (missingTarget) return;
    if (template && draft.prompt.includes("[Choose sources]")) {
      setScopeError(
        "Replace [Choose sources] with the exact selected sources or a public research query before saving.",
      );
      return;
    }
    setScopeError(undefined);
    const fields = routineWriteDraft(draft);
    if (editing)
      actions.update.mutate(
        { routineId: editing.id, changes: fields },
        { onSuccess: crud.onSaved("saved") },
      );
    else
      actions.create.mutate(
        { agentId, destination: null, ...fields },
        { onSuccess: crud.onSaved("created") },
      );
  };
  return (
    <AutomationShell
      agentId={agentId}
      region={crud.region}
      before={
        !selectedId &&
        templates.length > 0 && (
          <div className="mb-6 grid gap-4">
            <p className="text-sm text-muted-foreground">
              Included drafts · Off. Review the source scope, timezone and private delivery before
              creating a routine. Saving is your approval; enabling the agent never schedules these.
            </p>
            <SettingsList label="Included routine drafts">
              {templates.map((draft) => (
                <Item key={draft.id} asChild size="xs">
                  <li>
                    <ItemContent>
                      <ItemTitle>{draft.name}</ItemTitle>
                      <p className="text-sm text-muted-foreground">
                        {describeSchedule(draft.cron, "short")} · Off
                      </p>
                    </ItemContent>
                    <ItemActions>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => crud.editor.open(`template:${draft.id}`)}
                      >
                        Review draft
                      </Button>
                    </ItemActions>
                  </li>
                </Item>
              ))}
            </SettingsList>
          </div>
        )
      }
      deleteDialog={
        crud.deletion.value &&
        crud.deleteDialogProps(
          crud.deletion.value,
          `Delete ${crud.deletion.value.name}?`,
          `Its future runs stop (${describeSchedule(crud.deletion.value.cron, "short")}). Its memory is removed when its home desktop next syncs. Work it already did stays in ${name}’s work and your conversations. You can’t undo this.`,
          `${crud.deletion.value.name} deleted.`,
        )
      }
    >
      {selectedId ? (
        <RoutineApprovalView
          routine={selected}
          runs={selected ? runsFor(selected) : []}
          revision={selectedRevision}
          loading={routines.isPending}
          error={routines.error}
          onRetry={() => void routines.refetch()}
          onShowAll={onShowAllRoutines}
          {...rowActions}
        />
      ) : (
        <div className="@container/routines grid min-w-0 gap-4">
          {list.length > 0 && (
            <PageToolbar
              search={
                showSearch
                  ? {
                      label: "Search routines",
                      placeholder: `Search ${list.length} routines`,
                      value: query,
                      onChange: (value) => {
                        setQuery(value);
                        setPageIndex(0);
                      },
                    }
                  : undefined
              }
              filters={
                showSearch && (
                  <FilterBar
                    aria-label="Routine filters"
                    value={filter === "all" ? {} : { status: { operator: "is", values: [filter] } }}
                    fields={[optionField("status", "Status", Repeat, filterOptions)]}
                    onValueChange={(value) => {
                      setFilter(
                        filterOptions.find((option) => option.value === value.status?.values[0])
                          ?.value ?? "all",
                      );
                      setPageIndex(0);
                    }}
                    onClear={() => {
                      setFilter("all");
                      setPageIndex(0);
                    }}
                  />
                )
              }
              actions={addButton}
            />
          )}
          <GroupedSettingsList
            items={list}
            groups={page.groups.map(({ group, routines: items }) => ({
              key: group,
              title: groupTitles[group],
              items,
            }))}
            loading={routines.isPending}
            error={routines.error}
            label="Routines"
            noun="routines"
            onRetry={() => void routines.refetch()}
            empty={
              <ContentNotice
                variant="compact"
                icon={CalendarClock}
                title="No routines yet"
                description="Schedule a daily briefing, check for replies or get a weekly project update."
                action={addButton}
              />
            }
            noMatch={<ContentNotice variant="compact" icon={Search} title="No routines match" />}
            renderRow={(routine) => (
              <RoutineRow
                key={routine.id}
                routine={routine}
                run={runsFor(routine)[0]}
                now={now}
                actions={rowActions}
              />
            )}
          />
          {!routines.isPending && !routines.error && page.pageCount > 1 && (
            <Pager
              name="Routines"
              summary={`${page.start + 1}–${page.end} of ${page.total} routines`}
              pageIndex={page.pageIndex}
              pageCount={page.pageCount}
              canPrevious={page.pageIndex > 0}
              canNext={page.pageIndex + 1 < page.pageCount}
              onPageChange={setPageIndex}
            />
          )}
        </div>
      )}
      {selected && (
        <div className="mt-6 border-t pt-6">
          <AgentMemory
            key={selected.id}
            agentId={agentId}
            homeDevice={homeDevice}
            scope={{ kind: "routine", id: selected.id }}
          />
        </div>
      )}
      {crud.editor.value && (
        <RoutineEditor
          key={crud.editor.value}
          editing={editing?.name ?? (editingId ? "routine" : undefined)}
          disabled={missingTarget}
          initial={routineInitial(editing, template)}
          pending={crud.pending}
          error={
            missingTarget
              ? "This routine is no longer available. Your draft cannot be saved."
              : (scopeError ?? crud.saveError)
          }
          onSave={save}
          onCancel={crud.close}
          onRestoreFocus={crud.editor.restoreFocus}
        />
      )}
    </AutomationShell>
  );
}
