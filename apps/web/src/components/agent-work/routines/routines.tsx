import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import type { MarketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { optionField, useAutomationCrud } from "../work-hooks";
import { AutomationShell, EditDeleteActions, GroupedSettingsList, SourceWarning } from "../work-ui";
import { routineWriteDraft, type RoutineDraft } from "./editor/routine-draft";
import { RoutineEditor } from "./editor/routine-editor";
import { RoutineApprovalView } from "./routine-approval-view";
import { describeSchedule } from "./schedule";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { PageToolbar } from "@/components/layout/page-layout";
import { SettingsList } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import {
  needsApproval,
  routineEnded,
  type RoutineFilter,
  type RoutineGroup,
} from "@/lib/agent-work/routines/groups";
import { routinePage } from "@/lib/agent-work/routines/page";
import { formatDateTime, formatTimeZone, formatZonedDateTime } from "@/lib/format/date";
import { agentLink } from "@/lib/navigation/record-links";
import {
  useApproveRoutine,
  useRoutineActions,
  useUpdateRoutine,
} from "@/queries/agent-work/mutations";
import { routinesOptions } from "@/queries/agent-work/server";
import { CalendarClock, Hand, Plus, Repeat, Search } from "lucide-react";
import { toast } from "sonner";

const groupTitles: Record<RoutineGroup, string> = {
  needsYou: "Needs you",
  soon: "Next 24 hours",
  later: "Later",
  paused: "Paused",
  ended: "Ended",
};

const filterOptions = [
  { value: "needsYou", label: "Needs you" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "ended", label: "Ended" },
] as const satisfies readonly { value: RoutineFilter; label: string }[];

export type RoutineRowActions = {
  onEdit: (routineId: string) => void;
  onDelete: (routine: AgentRoutineView) => void;
  onApprove: (routine: AgentRoutineView) => void;
  onEnabledChange: (routine: AgentRoutineView, enabled: boolean) => void;
  approvingId?: string;
  togglingId?: string;
};

function RoutineRow({
  routine,
  now,
  actions,
}: {
  routine: AgentRoutineView;
  now: number;
  actions: RoutineRowActions;
}) {
  const { organizationId } = useWorkspaceScope();
  const ended = routineEnded(routine, now);
  const approval = !ended && needsApproval(routine);
  const next = !ended && !approval && routine.enabled && routine.nextFireAt;
  return (
    <Item asChild size="xs">
      <li className="group/row">
        <ItemMedia variant="icon">
          <CalendarClock aria-hidden="true" className="text-muted-foreground" />
        </ItemMedia>
        <ItemContent>
          <div className="grid min-w-0 gap-2 @3xl/routines:grid-cols-3 @3xl/routines:gap-6">
            <div className="min-w-0 space-y-1 @3xl/routines:col-span-2">
              <div className="flex min-w-0">
                <ItemTitle>
                  <Link
                    {...agentLink(organizationId, routine.userAgentId, {
                      view: "routines",
                      routineId: routine.id,
                    })}
                    className="truncate hover:underline"
                  >
                    {routine.name}
                  </Link>
                </ItemTitle>
              </div>
              <ItemDescription>{routine.prompt}</ItemDescription>
              {!ended && <SourceWarning source="schedule" />}
              {(ended || approval) && (
                <div className="pt-1">
                  {ended ? (
                    <Tag>Ended</Tag>
                  ) : (
                    <span className="flex items-center gap-2 text-xs text-warning-text">
                      <Hand aria-hidden className="size-3.5 shrink-0" />
                      Approval required before this routine can run
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <ActionTooltip
                label={formatTimeZone(routine.timezone, routine.nextFireAt ?? undefined)}
              >
                <ItemDescription tabIndex={0}>{describeSchedule(routine.cron)}</ItemDescription>
              </ActionTooltip>
              {!!next && (
                <ItemDescription
                  title={`${formatZonedDateTime(next, routine.timezone)} in the schedule’s time zone`}
                >
                  Next run {formatDateTime(next)}
                </ItemDescription>
              )}
              {routine.expiresAt && (
                <ItemDescription title={formatZonedDateTime(routine.expiresAt, routine.timezone)}>
                  {ended ? "Deadline" : "Ends"}{" "}
                  {formatZonedDateTime(routine.expiresAt, routine.timezone)}
                </ItemDescription>
              )}
              {routine.maxRuns !== null && (
                <ItemDescription>
                  {routine.runsStarted} of {routine.maxRuns} runs started
                </ItemDescription>
              )}
            </div>
          </div>
        </ItemContent>
        <div className="flex self-start @3xl/routines:w-44 @3xl/routines:justify-end">
          <ItemActions>
            <EditDeleteActions
              name={routine.name}
              onEdit={() => actions.onEdit(routine.id)}
              onDelete={() => actions.onDelete(routine)}
            />
            {approval ? (
              <PendingButton
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Approve ${routine.name}`}
                disabled={!!actions.approvingId}
                pending={actions.approvingId === routine.id}
                onClick={() => actions.onApprove(routine)}
              >
                Approve
              </PendingButton>
            ) : (
              !ended && (
                <Switch
                  aria-label={`Run ${routine.name} on schedule`}
                  checked={routine.enabled}
                  disabled={actions.togglingId === routine.id}
                  onCheckedChange={(enabled) => actions.onEnabledChange(routine, enabled)}
                />
              )
            )}
          </ItemActions>
        </div>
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
  const list = routines.data ?? [];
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
    onEdit: (routineId) => {
      const routine = list.find((row) => row.id === routineId);
      if (!routine) return;
      askAgent(
        {
          ownAgentId: agentId,
          body: `Update your routine ${JSON.stringify(routine.name)} (routine ID: ${routine.id}). Keep other settings unchanged. Changes: `,
        },
        () => crud.editor.open(routineId),
      );
    },
    onDelete: (routine) => crud.deletion.open(routine),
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
    <Button
      type="button"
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
      <Plus aria-hidden="true" />
      New routine
    </Button>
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
                        {describeSchedule(draft.cron)} · Off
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
          `Its future runs stop (${describeSchedule(crud.deletion.value.cron)}). Its memory is removed when its home desktop next syncs. Work it already did stays in ${name}’s work and your conversations. You can’t undo this.`,
          `${crud.deletion.value.name} deleted.`,
        )
      }
    >
      {selectedId ? (
        <RoutineApprovalView
          routine={selected}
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
              search={{
                label: "Search routines",
                placeholder: `Search ${list.length} routines`,
                value: query,
                onChange: (value) => {
                  setQuery(value);
                  setPageIndex(0);
                },
              }}
              filters={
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
                action={addButton}
              />
            }
            noMatch={<ContentNotice variant="compact" icon={Search} title="No routines match" />}
            renderRow={(routine) => (
              <RoutineRow key={routine.id} routine={routine} now={now} actions={rowActions} />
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
