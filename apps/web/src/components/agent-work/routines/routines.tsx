import type { AgentRoutineView } from "@substrate/contracts/agent-work";
import type { MarketplaceRoutineDraft } from "@substrate/contracts/agents/marketplace";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { SourceWarning, SourceWarnings } from "../source-warning";
import { WorkRowLoading } from "../work-ui";
import { routineWriteDraft, type RoutineDraft } from "./editor/routine-draft";
import { RoutineEditor } from "./editor/routine-editor";
import { RoutineApprovalView } from "./routine-approval-view";
import { describeSchedule } from "./schedule";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar } from "@/components/filters";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { PageToolbar, PageToolbarActions } from "@/components/layout/page-layout";
import { SettingsList } from "@/components/layout/settings-section";
import { Pager } from "@/components/table/pagination/table-pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { listPhase } from "@/lib/resource-state";
import { useRoutineActions } from "@/queries/agent-work/mutations";
import { routinesOptions } from "@/queries/agent-work/server";
import { CalendarClock, Hand, Pencil, Plus, Repeat, Search, Trash2 } from "lucide-react";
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
  onEdit,
  onDelete,
  onApprove,
  onEnabledChange,
  approvingId,
  togglingId,
}: { routine: AgentRoutineView; now: number } & RoutineRowActions) {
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
            <RowActions label={`Actions for ${routine.name}`}>
              <RowAction label={`Edit ${routine.name}`} onClick={() => onEdit(routine.id)}>
                <Pencil />
              </RowAction>
              <RowAction
                label={`Delete ${routine.name}`}
                destructive
                onClick={() => onDelete(routine)}
              >
                <Trash2 />
              </RowAction>
            </RowActions>
            {approval ? (
              <PendingButton
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Approve ${routine.name}`}
                disabled={!!approvingId}
                pending={approvingId === routine.id}
                onClick={() => onApprove(routine)}
              >
                Approve
              </PendingButton>
            ) : (
              !ended && (
                <Switch
                  aria-label={`Run ${routine.name} on schedule`}
                  checked={routine.enabled}
                  disabled={togglingId === routine.id}
                  onCheckedChange={(enabled) => onEnabledChange(routine, enabled)}
                />
              )
            )}
          </ItemActions>
        </div>
      </li>
    </Item>
  );
}

function NewRoutineButton({ onAdd }: { onAdd: () => void }) {
  return (
    <Button type="button" size="sm" onClick={onAdd}>
      <Plus aria-hidden="true" />
      New routine
    </Button>
  );
}

function RoutineList({
  routines,
  now,
  loading,
  error,
  onRetry,
  onAdd,
  ...actions
}: {
  routines: AgentRoutineView[];
  now: number;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onAdd: () => void;
} & RoutineRowActions) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RoutineFilter>("all");
  const [pageIndex, setPageIndex] = useState(0);
  const page = routinePage(routines, { now, query, filter, pageIndex });
  const groups = page.groups;
  return (
    <div className="@container/routines grid min-w-0 gap-4">
      {routines.length > 0 && (
        <PageToolbar>
          <div className="flex w-full min-w-0 flex-1 sm:w-72 sm:flex-none">
            <Input
              type="search"
              aria-label="Search routines"
              placeholder={`Search ${routines.length} routines`}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPageIndex(0);
              }}
            />
          </div>
          <FilterBar
            aria-label="Routine filters"
            value={filter === "all" ? {} : { status: { operator: "is", values: [filter] } }}
            fields={[
              {
                id: "status",
                label: "Status",
                icon: Repeat,
                kind: "option",
                operators: ["is"],
                options: [...filterOptions],
              },
            ]}
            onValueChange={(value) => {
              setFilter(
                filterOptions.find((option) => option.value === value.status?.values[0])?.value ??
                  "all",
              );
              setPageIndex(0);
            }}
            onClear={() => {
              setFilter("all");
              setPageIndex(0);
            }}
          />
          <PageToolbarActions>
            <NewRoutineButton onAdd={onAdd} />
          </PageToolbarActions>
        </PageToolbar>
      )}
      <ListBody
        phase={listPhase({ items: routines, loading, error })}
        loading={
          <div role="status" aria-label="Loading routines">
            <SettingsList hidden>
              <WorkRowLoading />
              <WorkRowLoading />
            </SettingsList>
          </div>
        }
        error={<ErrorState variant="compact" title="Couldn’t load routines" onRetry={onRetry} />}
        empty={
          <ContentNotice
            variant="compact"
            icon={CalendarClock}
            title="No routines yet"
            action={<NewRoutineButton onAdd={onAdd} />}
          />
        }
      >
        {() =>
          groups.length ? (
            <div className="grid min-w-0 gap-6" role="list" aria-label="Routines">
              {groups.map(({ group, routines: items }) => (
                <div role="listitem" key={group}>
                  <SettingsList
                    title={`${groupTitles[group]} (${items.length})`}
                    label={groupTitles[group]}
                  >
                    {items.map((routine) => (
                      <RoutineRow key={routine.id} routine={routine} now={now} {...actions} />
                    ))}
                  </SettingsList>
                </div>
              ))}
            </div>
          ) : (
            <ContentNotice variant="compact" icon={Search} title="No routines match" />
          )
        }
      </ListBody>
      {!loading && !error && page.pageCount > 1 && (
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
  );
}

const blank = (): RoutineDraft => ({
  name: "",
  prompt: "",
  cron: "0 9 * * 1-5",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  enabled: true,
});

const saveFailed = "We couldn’t save this routine. Try again.";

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
  const askAgent = useAgentAction();
  const toggles = useRoutineActions(userId, organizationId);
  const now = useNow(true, 60_000);
  const region = useRef<HTMLDivElement>(null);
  const editor = useStateDialog<string>(region);
  const deletion = useStateDialog<AgentRoutineView>(region);
  const editingId = editor.value;
  const deleting = deletion.value;
  const saveError = actions.create.error ?? actions.update.error;
  const editing = routines.data?.find((routine) => routine.id === editingId);
  const template = templates.find((entry) => `template:${entry.id}` === editingId);
  const [scopeError, setScopeError] = useState<string>();
  const close = () => {
    editor.close();
    actions.create.reset();
    actions.update.reset();
    setScopeError(undefined);
  };
  const onSaved = (verb: string) => () => {
    toast.success(`Routine ${verb}.`);
    close();
  };
  const save = (draft: RoutineDraft) => {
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
        { onSuccess: onSaved("saved") },
      );
    else
      actions.create.mutate(
        { agentId, destination: null, ...fields },
        { onSuccess: onSaved("created") },
      );
  };
  const rowActions: RoutineRowActions = {
    onEdit: (routineId) => {
      const routine = routines.data?.find((row) => row.id === routineId);
      if (!routine) return;
      askAgent(
        {
          ownAgentId: agentId,
          body: `Update your routine ${JSON.stringify(routine.name)} (routine ID: ${routine.id}). Keep other settings unchanged. Changes: `,
        },
        () => editor.open(routineId),
      );
    },
    onDelete: (routine) => deletion.open(routine),
    approvingId: actions.approve.isPending ? actions.approve.variables.routineId : undefined,
    onApprove: (routine) =>
      actions.approve.mutate(
        { routineId: routine.id, revision: routine.revision },
        {
          onSuccess: () => toast.success(`${routine.name} approved.`),
          onError: (error) =>
            toast.error(
              actionErrorMessage(
                error,
                "We couldn't approve this routine. It may have changed; check it and try again.",
              ),
            ),
        },
      ),
    togglingId: toggles.update.isPending ? toggles.update.variables.routineId : undefined,
    onEnabledChange: (routine, enabled) =>
      toggles.update.mutate(
        { routineId: routine.id, changes: { enabled } },
        {
          onSuccess: () => toast.success(`${routine.name} ${enabled ? "turned on" : "paused"}.`),
          onError: (error) =>
            toast.error(actionErrorMessage(error, "We couldn’t change this routine. Try again.")),
        },
      ),
  };
  let initial = blank();
  if (editing)
    initial = {
      name: editing.name,
      prompt: editing.prompt,
      cron: editing.cron,
      timezone: editing.timezone,
      enabled: editing.enabled,
      expiresAt: editing.expiresAt,
      maxRuns: editing.maxRuns,
    };
  else if (template)
    initial = {
      ...blank(),
      name: template.name,
      cron: template.cron,
      enabled: false,
      prompt: `${template.instructions}\n\nSource scope: [Choose sources]`,
    };
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      {!selectedId && templates.length > 0 && (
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
                      onClick={() => editor.open(`template:${draft.id}`)}
                    >
                      Review draft
                    </Button>
                  </ItemActions>
                </li>
              </Item>
            ))}
          </SettingsList>
        </div>
      )}
      <SourceWarnings agentId={agentId}>
        {selectedId ? (
          <RoutineApprovalView
            routine={routines.data?.find((routine) => routine.id === selectedId)}
            revision={selectedRevision}
            loading={routines.isPending}
            error={routines.error}
            onRetry={() => void routines.refetch()}
            onShowAll={onShowAllRoutines}
            {...rowActions}
          />
        ) : (
          <RoutineList
            routines={routines.data ?? []}
            now={now}
            loading={routines.isPending}
            error={routines.error}
            onRetry={() => void routines.refetch()}
            onAdd={() =>
              askAgent(
                {
                  ownAgentId: agentId,
                  body: `Create a routine for me. Schedule and time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}), instructions and report destination: `,
                },
                () => editor.open("new"),
              )
            }
            {...rowActions}
          />
        )}
        {selectedId && routines.data?.some((routine) => routine.id === selectedId) && (
          <div className="mt-6 border-t pt-6">
            <AgentMemory
              key={selectedId}
              agentId={agentId}
              homeDevice={homeDevice}
              scope={{ kind: "routine", id: selectedId }}
            />
          </div>
        )}
        {editingId && (
          <RoutineEditor
            key={editingId}
            editing={editing?.name}
            initial={initial}
            pending={actions.create.isPending || actions.update.isPending}
            error={scopeError ?? (saveError && actionErrorMessage(saveError, saveFailed))}
            onSave={save}
            onCancel={close}
            onRestoreFocus={editor.restoreFocus}
          />
        )}
      </SourceWarnings>
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          description={`Its future runs stop (${describeSchedule(deleting.cron)}). Its memory is removed when its home desktop next syncs. Work it already did stays in ${name}’s work and your conversations. You can’t undo this.`}
          confirmLabel="Delete routine"
          destructive
          pending={actions.remove.isPending}
          error={actions.remove.error}
          errorDescription="We couldn’t delete this routine. Try again."
          onConfirm={() =>
            actions.remove.mutate(deleting.id, {
              onSuccess: () => {
                toast.success(`${deleting.name} deleted.`);
                deletion.close();
              },
            })
          }
          onClose={() => {
            deletion.close();
            actions.remove.reset();
          }}
          onRestoreFocus={deletion.restoreFocus}
        />
      )}
    </div>
  );
}
