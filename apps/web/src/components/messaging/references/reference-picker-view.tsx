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
import { entityKinds } from "@/components/context/entity-kinds";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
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

const tabLabels = {
  all: "All",
  person: "People",
  agent: "Agents",
  channel: "Channels",
  thread: "Threads",
};

/** A tab's label: a record type's plural, or the name of a non-record tab. */
function kindLabel(tab: ReferenceTab) {
  return isReferenceEntityKind(tab) ? recordTypes[tab].plural : tabLabels[tab];
}

function optionDescription(item: {
  conversationName?: string;
  locationTitle?: string;
  status?: TaskStatus;
}) {
  if (item.conversationName) return `In ${item.conversationName}`;
  const parts = [item.locationTitle, item.status && taskStatusLabels[item.status]];
  return parts.filter(Boolean).join(" · ") || undefined;
}

function groupByKind<T extends { kind: ReferenceKind }>(rows: readonly T[]) {
  const groups: { kind: ReferenceKind; rows: T[] }[] = [];
  for (const row of rows) {
    const group = groups.find((item) => item.kind === row.kind);
    if (group) group.rows.push(row);
    else groups.push({ kind: row.kind, rows: [row] });
  }
  return groups;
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
  truncatedKinds = [],
  onKindChange,
  onRetry,
  onInsert,
}: {
  query: string;
  kind: ReferenceTab;
  kinds: readonly ReferenceTab[];
  results: {
    id: string;
    kind: ReferenceKind;
    title: string;
    image?: string | null;
    avatar?: AgentAvatarCode | null;
    provider?: ExternalProvider | null;
    conversationName?: string;
    locationTitle?: string;
    status?: TaskStatus;
  }[];
  loading?: boolean;
  error?: Error | null;
  truncatedKinds?: readonly ReferenceKind[];
  onKindChange: (kind: ReferenceTab) => void;
  onRetry?: () => void;
  onInsert: (token: string, reference: WorkspaceReference) => void;
}) {
  const [activeId, setActiveId] = useState<string>();
  const link = useContext(ReferencePickerLink);
  const ownListId = useId();
  const listId = link?.listId ?? ownListId;
  const list = useRef<HTMLDivElement>(null);
  const phase = listPhase({ items: results, loading, error });
  const groups = groupByKind(
    phase.status === "ready" || phase.status === "stale" ? phase.items : [],
  );
  const available = groups.flatMap((group) => group.rows);
  const optionId = (item: { id: string; kind: ReferenceKind }) =>
    `${listId}-${item.kind}-${item.id}`;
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
  const insert = (item: (typeof results)[number]) =>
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
      const index = kinds.indexOf(kind);
      changeKind(kinds[(index + delta + kinds.length) % kinds.length]!);
    },
  }));
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Keep the selected option in view after the selection renders.
  }, [selectedId, selectedIndex]);
  const renderOption = (item: (typeof results)[number]) => (
    <ReferencePickerOption
      id={optionId(item)}
      key={optionId(item)}
      kind={item.kind}
      title={item.title}
      image={item.image}
      avatar={item.avatar}
      provider={item.provider}
      status={item.status}
      description={optionDescription(item)}
      selected={item === selected}
      onFocus={() => setActiveId(optionId(item))}
      onSelect={() => insert(item)}
    />
  );
  return (
    <Tabs
      value={kind}
      onValueChange={(value) => {
        const next = kinds.find((kind) => kind === value);
        if (next) changeKind(next);
      }}
      asChild
    >
      <section
        aria-label="Insert workspace reference"
        className="flex max-h-96 min-h-0 flex-col gap-2 overflow-hidden p-2"
      >
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto">
          <TabsList aria-label="Reference type">
            {kinds.map((type) => (
              <TabsTrigger
                key={type}
                value={type}
                focusStyle={type === "channel" || type === "thread" ? "none" : "ring"}
              >
                {kindLabel(type)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {query && (
          <p className="shrink-0 truncate px-2 text-xs text-muted-foreground" title={query}>
            Results for “{query}”
          </p>
        )}
        {kinds.map((type) => (
          <TabsContent key={type} value={type} forceMount hidden={type !== kind} asChild>
            <div ref={type === kind ? list : undefined} className="min-h-8 flex-1 overflow-y-auto">
              {type === kind && (
                <>
                  <ReferenceSearchNotice phase={phase} onRetry={onRetry} />
                  <div
                    id={listId}
                    role="listbox"
                    aria-label="References"
                    onKeyDown={(event) => {
                      if (
                        event.nativeEvent.isComposing ||
                        !["ArrowDown", "ArrowUp"].includes(event.key)
                      )
                        return;
                      event.preventDefault();
                      const next = move(event.key === "ArrowDown" ? 1 : -1);
                      if (next) document.getElementById(optionId(next))?.focus();
                    }}
                  >
                    {kind === "all"
                      ? groups.map((group) => (
                          <div
                            key={group.kind}
                            role="group"
                            aria-labelledby={`${listId}-${group.kind}-heading`}
                          >
                            <div
                              id={`${listId}-${group.kind}-heading`}
                              aria-hidden="true"
                              className="flex items-baseline justify-between gap-2 px-2 pt-2 pb-1 text-xs text-muted-foreground"
                            >
                              <span className="font-medium">{kindLabel(group.kind)}</span>
                              {truncatedKinds.includes(group.kind) && <span>Top matches</span>}
                            </div>
                            {group.rows.map(renderOption)}
                          </div>
                        ))
                      : available.map(renderOption)}
                  </div>
                </>
              )}
            </div>
          </TabsContent>
        ))}
        <Separator className="max-md:hidden" />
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
    </Tabs>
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
  kind,
  title,
  image,
  avatar,
  provider,
  description,
  status,
  selected,
  onFocus,
  onSelect,
}: {
  id: string;
  kind: ReferenceKind;
  title: string;
  image?: string | null;
  avatar?: AgentAvatarCode | null;
  provider?: ExternalProvider | null;
  description?: string;
  status?: TaskStatus;
  selected: boolean;
  onFocus: () => void;
  onSelect: () => void;
}) {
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
  // The group heading already says "Agents", so only an external assistant gets a tag: its provider.
  const label = provider ? (
    <span className="flex flex-wrap items-center gap-x-1.5">
      {plainReferenceText(title)}
      <ActorKindTag actor={actor} size="sm" />
    </span>
  ) : (
    plainReferenceText(title)
  );
  return (
    <Button
      id={id}
      type="button"
      role="option"
      aria-selected={selected}
      variant="property"
      size="default"
      tabIndex={selected ? 0 : -1}
      className="w-full whitespace-normal"
      onFocus={onFocus}
      onClick={onSelect}
    >
      <OptionContent icon={icon} title={label} description={description} />
    </Button>
  );
}
