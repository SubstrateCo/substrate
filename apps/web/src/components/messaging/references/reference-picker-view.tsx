import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import {
  isReferenceEntityKind,
  referenceToken,
  type ReferenceKind,
  type ReferenceTab,
} from "@substrate/contracts/messaging/references";
import { recordTypes } from "@substrate/contracts/records";
import { taskStatusLabels, type TaskStatus } from "@substrate/contracts/tasks";

import {
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ErrorState } from "../../feedback/states/error-state";
import type { WorkspaceReference } from "./entity-reference";
import { ReferencePickerLink } from "./reference-picker-context";
import { entityKinds } from "@/components/records/entity-kinds";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { FilterBar, type FilterField } from "@/components/filters";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { actorIdentity } from "@/lib/actors/identity";
import { plainReferenceText } from "@/lib/messaging/reference-token";
import { listPhase, type ListPhase } from "@/lib/resource-state";
import { cn } from "cn";
import { ListFilter } from "lucide-react";

const tabLabels = {
  all: "All",
  person: "People",
  agent: "Agents",
  channel: "Channels",
  thread: "Threads",
};

/** A kind's label: a record type's plural, or a non-record label. */
function kindLabel(tab: ReferenceTab) {
  return isReferenceEntityKind(tab) ? recordTypes[tab].plural : tabLabels[tab];
}

type ReferenceResult = {
  id: string;
  kind: ReferenceKind;
  title: string;
  image?: string | null;
  avatar?: AgentAvatarCode | null;
  provider?: ExternalProvider | null;
  conversationName?: string;
  locationTitle?: string;
  status?: TaskStatus;
};

function optionDescription(item: ReferenceResult) {
  if (item.conversationName) return `In ${item.conversationName}`;
  const parts = [item.locationTitle, item.status && taskStatusLabels[item.status]];
  return parts.filter(Boolean).join(" · ") || undefined;
}

function ReferenceSearchNotice({
  phase,
  onRetry,
}: {
  phase: ListPhase<unknown>;
  onRetry?: () => void;
}) {
  if (phase.status === "loading")
    return (
      <div role="status" aria-label="Searching references">
        <ReferencePickerLoadingOption />
        <ReferencePickerLoadingOption />
        <ReferencePickerLoadingOption />
      </div>
    );
  if (phase.status === "error")
    return <ErrorState variant="compact" title="Couldn’t search references" onRetry={onRetry} />;
  if (phase.status === "stale")
    return <StaleNotice title="Couldn’t search references" onRetry={onRetry} />;
  if (phase.status === "empty")
    return (
      <p className="px-2 py-1.5 text-center text-sm text-muted-foreground">
        No accessible references found.
      </p>
    );
  return null;
}

export function ReferencePickerView({
  query,
  kind,
  kinds,
  results,
  loading = false,
  error,
  groupLimit,
  onKindChange,
  onRetry,
  onInsert,
}: {
  query: string;
  kind: ReferenceTab;
  kinds: readonly ReferenceTab[];
  results: ReferenceResult[];
  loading?: boolean;
  error?: Error | null;
  groupLimit?: number;
  onKindChange: (kind: ReferenceTab) => void;
  onRetry?: () => void;
  onInsert: (token: string, reference: WorkspaceReference) => void;
}) {
  const [activeId, setActiveId] = useState<string>();
  const filterControl = useRef<HTMLDivElement>(null);
  const conversationKinds = kinds.every((type) => type === "channel" || type === "thread");
  const filterFields: FilterField<"type">[] = [
    {
      id: "type",
      label: "Type",
      kind: "option",
      icon: ListFilter,
      options: kinds.flatMap((type) => {
        if (type === "all") return [];
        const Icon = entityKinds[type].icon;
        return [
          {
            value: type,
            label: kindLabel(type),
            detail: `@${type === "person" ? "user" : type}:`,
            icon: <Icon aria-hidden="true" />,
          },
        ];
      }),
    },
  ];
  const link = useContext(ReferencePickerLink);
  const ownListId = useId();
  const listId = link?.listId ?? ownListId;
  const phase = listPhase({ items: results, loading, error });
  const rows = phase.status === "ready" || phase.status === "stale" ? phase.items : [];
  const groups = kind === "all" ? [...Map.groupBy(rows, (row) => row.kind)] : undefined;
  const available = groups ? groups.flatMap(([, items]) => items) : rows;
  const optionId = (item: ReferenceResult) => `${listId}-${item.kind}-${item.id}`;
  const selectedIndex = Math.max(
    0,
    available.findIndex((item) => optionId(item) === activeId),
  );
  const selected = available.at(selectedIndex);
  const selectedId = selected ? optionId(selected) : undefined;
  const onActiveOptionChange = link?.onActiveOptionChange;
  useEffect(() => {
    onActiveOptionChange?.(selectedId);
    return () => onActiveOptionChange?.(undefined);
  }, [selectedId, onActiveOptionChange]);
  const noMatches = phase.status === "empty";
  const onDismiss = link?.onDismiss;
  useEffect(() => {
    if (noMatches && query.includes(" ")) onDismiss?.();
  }, [noMatches, query, onDismiss]);
  const insert = (item: ReferenceResult) =>
    onInsert(referenceToken(item.kind, item.id), {
      id: item.id,
      kind: item.kind,
      label: item.title,
      status: item.status && { value: item.status, label: taskStatusLabels[item.status] },
    });
  const move = (delta: number) => {
    if (!available.length) return undefined;
    const next = available.at((selectedIndex + delta + available.length) % available.length)!;
    setActiveId(optionId(next));
    return next;
  };
  const changeKind = (next: ReferenceTab) => {
    setActiveId(undefined);
    onKindChange(next);
  };
  useImperativeHandle(link?.handle, () => ({
    move: (delta) => {
      move(delta);
    },
    choose: () => {
      if (selected) insert(selected);
      return !!selected || loading;
    },
    cycle: (delta) => {
      if (!conversationKinds) {
        filterControl.current?.querySelector<HTMLButtonElement>("button")?.focus();
        return;
      }
      const index = kinds.findIndex((type) => type === kind);
      changeKind(kinds[(index + delta + kinds.length) % kinds.length]!);
    },
  }));
  useEffect(() => {
    const options = document.getElementById(listId)?.querySelectorAll('[role="option"]');
    const option = options?.[selectedIndex];
    if (option && option.id === selectedId) option.scrollIntoView({ block: "nearest" });
  }, [listId, selectedId, selectedIndex]);
  const renderOption = (item: ReferenceResult) => (
    <ReferencePickerOption
      id={optionId(item)}
      key={optionId(item)}
      item={item}
      selected={item === selected}
      onFocus={() => setActiveId(optionId(item))}
      onSelect={() => insert(item)}
    />
  );
  const resultList = (
    <div className="min-h-8 flex-1 overflow-y-auto">
      <ReferenceSearchNotice phase={phase} onRetry={onRetry} />
      <div
        id={listId}
        role="listbox"
        aria-label="References"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !["ArrowDown", "ArrowUp"].includes(event.key))
            return;
          event.preventDefault();
          const next = move(event.key === "ArrowDown" ? 1 : -1);
          if (next) document.getElementById(optionId(next))?.focus();
        }}
      >
        {groups
          ? groups.map(([group, items]) => (
              <div key={group} role="group" aria-labelledby={`${listId}-${group}-heading`}>
                <div
                  id={`${listId}-${group}-heading`}
                  aria-hidden="true"
                  className="flex items-baseline justify-between gap-2 px-2 pt-2 pb-1 text-xs text-muted-foreground"
                >
                  <span className="font-medium">{kindLabel(group)}</span>
                  {groupLimit !== undefined && items.length >= groupLimit && (
                    <span>Top matches</span>
                  )}
                </div>
                {items.map(renderOption)}
              </div>
            ))
          : available.map(renderOption)}
      </div>
    </div>
  );
  const content = (
    <section
      aria-label="Insert workspace reference"
      className="flex max-h-96 min-h-0 flex-col gap-2 overflow-hidden p-2"
    >
      {conversationKinds ? (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto">
          <TabsList aria-label="Reference type">
            {kinds.map((type) => (
              <TabsTrigger key={type} value={type} focusStyle="none">
                {kindLabel(type)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      ) : (
        <>
          <div
            ref={filterControl}
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-2"
          >
            <span className="text-xs font-medium text-muted-foreground">References</span>
            <FilterBar
              aria-label="Reference type"
              fields={filterFields}
              value={kind === "all" ? {} : { type: { operator: "is", values: [kind] } }}
              clearable={false}
              onValueChange={(value) => {
                const next = kinds.find((type) => type === value.type?.values[0]) ?? "all";
                changeKind(next);
              }}
            />
          </div>
          <p className="shrink-0 px-2 text-xs text-muted-foreground">
            Search by name, or narrow with{" "}
            <span className="font-medium">{kinds.includes("task") ? "@task:" : "@user:"}</span>
          </p>
        </>
      )}
      {query && (
        <p className="shrink-0 truncate px-2 text-xs text-muted-foreground" title={query}>
          Results for “{query}”
        </p>
      )}
      {conversationKinds ? (
        <TabsContent value={kind} asChild>
          {resultList}
        </TabsContent>
      ) : (
        resultList
      )}
      <div className="shrink-0 max-md:hidden">
        <Separator />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 text-xs text-muted-foreground max-md:hidden">
        <span className="flex items-center gap-1">
          <KbdGroup>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
          </KbdGroup>
          Navigate
        </span>
        <span className="flex items-center gap-1">
          <Kbd>Enter</Kbd>
          Insert
        </span>
        {kinds.length > 1 && (
          <span className="flex items-center gap-1">
            <Kbd>Tab</Kbd>
            Filter
          </span>
        )}
        <span className="flex items-center gap-1">
          <Kbd>Esc</Kbd>
          Close
        </span>
      </div>
    </section>
  );
  return conversationKinds ? (
    <Tabs
      value={kind}
      onValueChange={(value) => {
        const next = kinds.find((type) => type === value);
        if (next) changeKind(next);
      }}
      asChild
    >
      {content}
    </Tabs>
  ) : (
    content
  );
}

function OptionContent({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {icon}
      <span className="flex min-w-0 flex-col items-start text-left">
        <span className="wrap-anywhere">{title}</span>
        {description && (
          <span className="text-xs font-normal wrap-anywhere text-muted-foreground">
            {description}
          </span>
        )}
      </span>
    </span>
  );
}

function ReferencePickerLoadingOption() {
  return (
    <div
      aria-hidden="true"
      className={cn(buttonVariants({ variant: "property", size: "default" }), "w-full")}
    >
      <OptionContent
        icon={<SkeletonText width="1rem" className="shrink-0" />}
        title={<SkeletonText width="8rem" />}
        description={<SkeletonText width="6rem" />}
      />
    </div>
  );
}

function ReferencePickerOption({
  id,
  item,
  selected,
  onFocus,
  onSelect,
}: {
  id: string;
  item: ReferenceResult;
  selected: boolean;
  onFocus: () => void;
  onSelect: () => void;
}) {
  const { kind, title, image, avatar, status, provider } = item;
  const Icon = entityKinds[kind].icon;
  let icon = <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
  if (status) icon = <TaskStatusIcon status={status} />;
  const actor =
    kind === "person" || kind === "agent"
      ? actorIdentity({
          type: kind === "agent" ? "agent" : "human",
          name: title,
          image,
          avatar,
          provider,
        })
      : undefined;
  if (actor) icon = <ActorAvatar actor={actor} size="xs" />;
  const label =
    provider && actor ? (
      <span className="flex flex-wrap items-center gap-x-1.5">
        {plainReferenceText(title)}
        <ActorKindTag actor={actor} size="sm" />
      </span>
    ) : (
      plainReferenceText(title)
    );
  return (
    <div className="grid min-w-0 grid-cols-1">
      <Button
        id={id}
        type="button"
        role="option"
        aria-selected={selected}
        variant="property"
        size="default"
        tabIndex={selected ? 0 : -1}
        onFocus={onFocus}
        onClick={onSelect}
      >
        <span className="min-w-0 whitespace-normal">
          <OptionContent
            icon={icon}
            title={label}
            description={optionDescription(item)}
          />
        </span>
      </Button>
    </div>
  );
}
