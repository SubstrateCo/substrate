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
  type Ref,
} from "react";

import type { WorkspaceReference } from "./entity-reference";
import { ReferencePickerLink } from "./reference-picker-context";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { FilterBar, type FilterField } from "@/components/filters";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { taskPreview, useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { actorIdentity } from "@/lib/actors/identity";
import { plainReferenceText } from "@/lib/messaging/reference-token";
import { listPhase, type ListPhase } from "@/lib/resource-state";
import { ListFilter } from "lucide-react";

const tabLabels = {
  all: "All",
  person: "People",
  agent: "Agents",
  channel: "Channels",
  thread: "Threads",
  message: "Messages",
};

function kindLabel(tab: ReferenceTab) {
  return isReferenceEntityKind(tab) ? recordTypes[tab].plural : tabLabels[tab];
}

type ReferenceResult = {
  id: string;
  title: string;
  image?: string | null;
  avatar?: AgentAvatarCode | null;
  provider?: ExternalProvider | null;
  conversationName?: string;
  conversationId?: string;
  locationTitle?: string;
  status?: TaskStatus;
} & ({ kind: "agent"; ownerName: string } | { kind: Exclude<ReferenceKind, "agent"> });

function optionKey(item: ReferenceResult) {
  return `${item.kind}:${item.id}`.toLowerCase();
}

function optionDescription(item: ReferenceResult, conversationId?: string) {
  if (item.kind === "agent") return item.ownerName;
  if (item.kind === "thread" && conversationId && item.conversationId === conversationId)
    return "In this channel";
  if (item.conversationName) return `In ${item.conversationName}`;
  return (
    [item.locationTitle, item.status && taskStatusLabels[item.status]]
      .filter(Boolean)
      .join(" · ") || undefined
  );
}

function optionIcon(item: ReferenceResult) {
  const { kind, status } = item;
  if (status) return <TaskStatusIcon status={status} />;
  const Icon = entityKinds[kind].icon;
  return <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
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
        {[0, 1, 2].map((i) => (
          <div key={i} aria-hidden="true" className="flex items-center gap-2 px-2 py-1.5">
            <SkeletonText width="1rem" className="shrink-0" />
            <span className="flex flex-col gap-1">
              <SkeletonText width="8rem" />
              <SkeletonText width="6rem" />
            </span>
          </div>
        ))}
      </div>
    );
  if (phase.status === "error" || phase.status === "stale")
    return (
      <div className="px-2 py-3">
        {phase.status === "error" ? (
          <ErrorState variant="inline" title="Couldn’t search references" onRetry={onRetry} />
        ) : (
          <StaleNotice title="Couldn’t search references" onRetry={onRetry} />
        )}
      </div>
    );
  if (phase.status === "empty")
    return (
      <p className="px-2 py-1.5 text-center text-sm text-muted-foreground">
        No accessible references found.
      </p>
    );
  return null;
}

function ReferenceFilter({
  ref,
  kind,
  kinds,
  query,
  onChange,
}: {
  ref: Ref<HTMLDivElement>;
  kind: ReferenceTab;
  kinds: readonly ReferenceTab[];
  query: string;
  onChange: (kind: ReferenceTab) => void;
}) {
  const fields: FilterField<"type">[] = [
    {
      id: "type",
      label: "Type",
      kind: "option",
      icon: ListFilter,
      options: kinds
        .filter((type) => type !== "all")
        .map((type) => {
          const Icon = entityKinds[type].icon;
          return {
            value: type,
            label: kindLabel(type),
            detail: `@${type === "person" ? "user" : type}:`,
            icon: <Icon aria-hidden="true" />,
          };
        }),
    },
  ];
  return (
    <>
      <div ref={ref} className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-2">
        <span className="text-xs font-medium text-muted-foreground">References</span>
        <FilterBar
          aria-label="Reference type"
          fields={fields}
          value={kind === "all" ? {} : { type: { operator: "is", values: [kind] } }}
          clearable={false}
          onValueChange={(value) => {
            onChange(kinds.find((type) => type === value.type?.values[0]) ?? "all");
          }}
        />
      </div>
      {!query && kind === "all" && (
        <p className="shrink-0 px-2 text-xs text-muted-foreground">
          Search by name, or narrow with{" "}
          <span className="font-medium">{kinds.includes("task") ? "@task:" : "@user:"}</span>
        </p>
      )}
    </>
  );
}

type ReferencePickerProps = {
  conversationId?: string;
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
};

function useReferenceSelection({
  query,
  kind,
  kinds,
  results,
  loading = false,
  error,
  onKindChange,
  onInsert,
}: ReferencePickerProps) {
  const [activeKey, setActiveKey] = useState<string>();
  const filterControl = useRef<HTMLDivElement>(null);
  const conversationKinds = kinds.every((type) => type === "channel" || type === "thread");
  const link = useContext(ReferencePickerLink);
  const ownListId = useId();
  const listId = link?.listId ?? ownListId;
  const display = useTaskPreviewFields(results.some((item) => item.kind === "task"));
  const phase = listPhase({
    items: results.map((item) => taskPreview(item, display)),
    loading,
    error,
  });
  const rows = "items" in phase ? phase.items : [];
  const groups = kind === "all" ? [...Map.groupBy(rows, (row) => row.kind)] : undefined;
  const available = groups ? groups.flatMap(([, items]) => items) : rows;
  const optionId = (item: ReferenceResult) => `${listId}-${item.kind}-${item.id}`;
  const selectedIndex = Math.max(
    0,
    available.findIndex((item) => optionKey(item) === activeKey),
  );
  const selected = available.at(selectedIndex);
  const selectedId = selected && optionId(selected);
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

  const changeKind = (next: ReferenceTab) => {
    setActiveKey(undefined);
    onKindChange(next);
  };

  useImperativeHandle(link?.handle, () => ({
    move: (delta) => {
      if (!available.length) return;
      const next = available.at((selectedIndex + delta + available.length) % available.length)!;
      setActiveKey(optionKey(next));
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

  return {
    phase,
    groups,
    available,
    listId,
    command: { value: selected ? optionKey(selected) : "", onValueChange: setActiveKey },
    optionProps(item: ReferenceResult) {
      const value = optionKey(item);
      return {
        id: optionId(item),
        value,
        onSelect: () => insert(item),
        onFocus: () => setActiveKey(value),
      };
    },
    conversationKinds,
    filterControl,
    changeKind,
  };
}

export function ReferencePickerView(props: ReferencePickerProps) {
  const { conversationId, query, kind, kinds, groupLimit, onRetry } = props;
  const selection = useReferenceSelection(props);
  const { groups, conversationKinds, filterControl, changeKind } = selection;
  const renderOption = (item: ReferenceResult) => {
    const option = selection.optionProps(item);
    const description = optionDescription(item, conversationId);
    const actor =
      item.kind === "person" || item.kind === "agent"
        ? actorIdentity({
            type: item.kind === "agent" ? "agent" : "human",
            name: item.title,
            image: item.image,
            avatar: item.avatar,
            provider: item.provider,
          })
        : undefined;
    return (
      <CommandItem key={option.value} {...option}>
        {actor ? <ActorAvatar actor={actor} size="xs" /> : optionIcon(item)}
        <span className="flex min-w-0 flex-col items-start text-left">
          <span className="flex flex-wrap items-center gap-x-1.5 wrap-anywhere">
            {plainReferenceText(item.title)}
            {item.provider && <ActorKindTag actor={actor} size="sm" />}
          </span>
          {description && (
            <span className="text-xs font-normal wrap-anywhere text-muted-foreground">
              {description}
            </span>
          )}
        </span>
      </CommandItem>
    );
  };

  const resultList = (
    <div className="min-h-8 flex-1 overflow-y-auto">
      <ReferenceSearchNotice phase={selection.phase} onRetry={onRetry} />
      <Command shouldFilter={false} loop {...selection.command}>
        <CommandList id={selection.listId} aria-label="References">
          {groups
            ? groups.map(([group, items]) => (
                <CommandGroup
                  key={group}
                  heading={
                    <span className="flex items-baseline justify-between gap-2">
                      <span>{kindLabel(group)}</span>
                      {groupLimit !== undefined && items.length >= groupLimit && (
                        <span className="font-normal">Top matches</span>
                      )}
                    </span>
                  }
                >
                  {items.map(renderOption)}
                </CommandGroup>
              ))
            : selection.available.map(renderOption)}
        </CommandList>
      </Command>
    </div>
  );

  const content = (
    <section
      aria-label="Insert workspace reference"
      className="@container flex max-h-96 min-h-0 flex-col gap-2 overflow-y-auto p-3"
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
        <ReferenceFilter
          ref={filterControl}
          kind={kind}
          kinds={kinds}
          query={query}
          onChange={changeKind}
        />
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
      <div className="grid shrink-0 grid-cols-2 items-center gap-x-3 gap-y-2 px-2 text-xs text-muted-foreground max-md:hidden @sm:flex">
        {selection.command.value && (
          <>
            <span className="flex items-center gap-1">
              <KbdGroup>
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
              </KbdGroup>
              Navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Enter</Kbd>Insert
            </span>
          </>
        )}
        {kinds.length > 1 && (
          <span className="flex items-center gap-1">
            <Kbd>Tab</Kbd>Filter
          </span>
        )}
        <span className="flex items-center gap-1">
          <Kbd>Esc</Kbd>Close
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
