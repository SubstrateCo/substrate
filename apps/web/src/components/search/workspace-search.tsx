import type { ContextSearchKind } from "@substrate/contracts/context/input";

import { useHotkeys } from "@tanstack/react-hotkeys";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useLayoutEffect, useRef, useState } from "react";

import {
  personSearchMatches,
  searchResultItems,
  type PersonSearchMatch,
} from "./results/search-items";
import { SearchResult, SearchResultLoading } from "./results/search-result";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { OptionEditor } from "@/components/filters/editors/option-editor";
import { PageTabBar } from "@/components/layout/page-layout";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { desktopPlatform } from "@/lib/desktop/bridges";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useSearchLauncher } from "@/queries/context/launcher";
import { searchPagesOptions, useJoinSearchConversation } from "@/queries/context/search";
import { useLabels } from "@/queries/labels";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { Tag } from "lucide-react";

const kindLabels = {
  all: "All",
  task: "Tasks",
  file: "Files",
  project: "Projects",
  message: "Messages",
  channel: "Channels",
} as const satisfies Partial<Record<ContextSearchKind, string>>;
export type SearchKind = keyof typeof kindLabels;

function SearchLabels({
  organizationId,
  values,
  onChange,
}: {
  organizationId: string;
  values: string[];
  onChange: (ids: string[]) => void;
}) {
  const labels = useLabels(organizationId);
  const [open, setOpen] = useState(false);
  const active = resourceState(labels).data?.filter((label) => !label.archived) ?? [];
  const selected = active.filter((label) => values.includes(label.id));
  return (
    <div className="flex min-w-0 items-center gap-2 px-3 py-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm">
            <Tag aria-hidden="true" />
            {values.length ? `Any label (${values.length})` : "Filter by label"}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          variant="reference"
          align="start"
          onKeyDown={(event) => event.stopPropagation()}
        >
          <OptionEditor
            field={{
              kind: "option",
              id: "labels",
              label: "Labels",
              icon: Tag,
              multiple: true,
              operators: ["is"],
              loading: labels.isPending,
              error: labels.error ? "Couldn’t load labels." : undefined,
              emptyLabel: "No active labels.",
              options: (values.length >= 100 ? selected : active).map((label) => ({
                value: label.id,
                label: label.name,
              })),
            }}
            clause={{ operator: "is", values }}
            onChange={(clause) => onChange(clause ? [...clause.values].sort() : [])}
            onDone={() => setOpen(false)}
          />
          {values.length >= 100 && (
            <p role="status" className="p-2">
              Choose up to 100 labels.
            </p>
          )}
          {labels.error && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void labels.refetch()}>
              Retry loading labels
            </Button>
          )}
        </PopoverContent>
      </Popover>
      {values.length > 0 && (
        <>
          <span className="truncate text-xs">{selected.map((label) => label.name).join(", ")}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            Clear labels
          </Button>
        </>
      )}
    </div>
  );
}

function Hint({ keys, label }: { keys: string[]; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-flex gap-0.5">
        {keys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </span>
      {label}
    </span>
  );
}

function usePeopleResults(
  organizationId: string,
  userId: string,
  query: string,
  onClose: () => void,
) {
  const targets = useDirectMessageTargets(organizationId, userId, !!query);
  const directMessage = useDirectMessage(organizationId, {
    errorMessage: "We couldn’t open this conversation. Try again.",
  });
  const navigate = useNavigate();
  const people = personSearchMatches(query, targets.people, targets.agents);
  if (!people.length) return null;
  const openDirectMessage = (match: PersonSearchMatch) => {
    if (directMessage.isPending) return;
    directMessage.mutate(
      match.kind === "agent" ? { agentIds: [match.agent.id] } : { emails: [match.person.email] },
      {
        onSuccess: ({ id }) => {
          onClose();
          void navigate(messageLink(organizationId, id));
        },
      },
    );
  };
  const opening = directMessage.isPending ? directMessage.variables : undefined;
  const pendingId = opening
    ? people.find((match) =>
        match.kind === "agent"
          ? opening.agentIds?.[0] === match.agent.id
          : opening.emails?.[0] === match.person.email,
      )?.item.id
    : undefined;
  return (
    <CommandGroup heading="People">
      {people.map((match) => (
        <div key={match.item.id} className="px-1">
          <CommandItem
            value={`person-${match.item.id}`}
            aria-label={`Message ${match.item.name}`}
            aria-busy={pendingId === match.item.id || undefined}
            disabled={!!pendingId}
            onSelect={() => openDirectMessage(match)}
          >
            <ActorAvatar actor={match.item.actor} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{match.item.name}</span>
              {match.item.detail && (
                <span className="block truncate text-xs text-muted-foreground">
                  {match.item.detail}
                </span>
              )}
            </span>
          </CommandItem>
        </div>
      ))}
    </CommandGroup>
  );
}

function useSearchResults(
  organizationId: string,
  kind: SearchKind,
  query: string,
  apps: ReturnType<typeof useOrganizationApps>,
  labelIds: string[],
) {
  const client = useQueryClient();
  const search = useSearchDebounce(query, organizationId);
  const input = { organizationId, query, kind, labelIds: labelIds.length ? labelIds : undefined };
  const join = useJoinSearchConversation(input);
  const pages = searchPagesOptions(input);
  const cached = client.getQueryState(pages.queryKey)?.data !== undefined;
  const pending = !!query && search.pending && !cached;
  const launcher = !query && !labelIds.length && kind !== "channel";
  const suggestions = useSearchLauncher(organizationId, kind);
  const searching = !launcher && !pending;
  const results = useInfiniteQuery({ ...pages, enabled: apps.ready && searching });
  const hits = searching ? (resourceState(results).data?.pages.flat() ?? []) : suggestions;
  const items = pending ? [] : searchResultItems(hits, organizationId, apps);
  const loading = pending || (searching && results.isPending);
  const error = searching ? results.error : null;
  const hasMore = searching && results.hasNextPage;
  const errorState = error && (
    <ErrorState
      variant="compact"
      title="Couldn’t search workspace"
      onRetry={() =>
        void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch())
      }
    />
  );
  return { items, results, join, loading, errorState, hasMore };
}

function searchLabels(query: string, kind: SearchKind) {
  if (query)
    return {
      heading: "Results",
      title: `No results for “${query}”`,
      hint:
        kind === "all" ? "Check the spelling or try fewer words." : "Try All to search every type.",
    };
  return kind === "channel"
    ? { heading: "Browse channels", title: "No channels yet" }
    : { heading: "Jump to", title: "Type to search your workspace" };
}

export function WorkspaceSearch({
  organizationId,
  userId,
  kind: selectedKind,
  onKindChange: setKind,
  query,
  onClose,
  selectedId,
}: {
  organizationId: string;
  userId: string;
  kind: SearchKind;
  onKindChange: (kind: SearchKind) => void;
  query: string;
  onClose: () => void;
  selectedId?: string;
}) {
  const apps = useOrganizationApps();
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const filtered = labelIds.length > 0;
  const kinds: SearchKind[] = ["all"];
  if (apps.enabled("tasks")) kinds.push("task");
  if (filtered) kinds.push("file");
  else {
    if (apps.enabled("tasks")) kinds.push("project");
    kinds.push("message", "channel");
  }
  const kind = kinds.includes(selectedKind) ? selectedKind : "all";
  const trimmed = query.trim();
  const people = usePeopleResults(
    organizationId,
    userId,
    kind === "all" && !filtered ? trimmed : "",
    onClose,
  );
  const { items, results, join, loading, errorState, hasMore } = useSearchResults(
    organizationId,
    kind,
    trimmed,
    apps,
    labelIds,
  );
  const panel = useRef<HTMLElement>(null);
  const [panelTop, setPanelTop] = useState(0);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const reveal = () => {
      setPanelTop(panel.current?.getBoundingClientRect().top ?? 0);
      if (window.matchMedia("(max-width: 767px)").matches)
        panel.current
          ?.querySelector<HTMLElement>(`[data-search-kind="${kind}"]`)
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    reveal();
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, [kind]);
  useLayoutEffect(() => {
    setContainer(panel.current?.closest<HTMLElement>("[data-workspace-search]") ?? null);
  }, []);
  const switchKind = (step: number) =>
    setKind(kinds[(kinds.indexOf(kind) + step + kinds.length) % kinds.length]!);
  useHotkeys(
    [
      { hotkey: "Control+Tab", callback: () => switchKind(1) },
      { hotkey: "Control+Shift+Tab", callback: () => switchKind(-1) },
    ],
    { target: container },
  );
  const { heading, title, hint } = filtered
    ? {
        heading: "Results",
        title: "No results for these labels",
        hint: "Try another label or clear the filter.",
      }
    : searchLabels(trimmed, kind);
  const hasItems = items.length > 0;
  const showGroup = hasItems || (loading && !errorState);
  return (
    <section
      ref={panel}
      aria-label="Workspace search"
      className="flex h-96 min-h-0 min-w-0 flex-col overflow-hidden bg-popover max-md:flex-1 md:max-h-(--panel-max-height)"
      style={{ "--panel-max-height": `calc(100dvh - ${panelTop}px - var(--spacing) * 2)` }}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          event.target instanceof HTMLElement &&
          event.target.closest("button, a")
        )
          event.stopPropagation();
      }}
    >
      <Tabs
        listLayout="fill"
        grow={false}
        touchTarget="phone"
        contentLayout="column"
        value={kind}
        onValueChange={(value) => {
          const next = kinds.find((type) => type === value);
          if (next) setKind(next);
        }}
        layout="fill"
      >
        <div className="shrink-0 px-2">
          <PageTabBar variant="inline">
            <TabsList aria-label="Search type" aria-keyshortcuts="Control+Tab">
              {kinds.map((type) => (
                <TabsTrigger key={type} value={type} data-search-kind={type}>
                  {kindLabels[type]}
                </TabsTrigger>
              ))}
            </TabsList>
          </PageTabBar>
        </div>
        {(kind === "all" || kind === "task" || kind === "file") && (
          <SearchLabels
            organizationId={organizationId}
            values={labelIds}
            onChange={(ids) => {
              if (kind === "file" && !ids.length) setKind("all");
              setLabelIds(ids);
            }}
          />
        )}
        <TabsContent value={kind}>
          <CommandList label="Search results">
            {hasItems && errorState && <div className="px-3">{errorState}</div>}
            {people}
            {showGroup && (
              <CommandGroup heading={heading}>
                {!hasItems && <SearchResultLoading browsing={kind === "channel" && !trimmed} />}
                {items.map((item) => (
                  <SearchResult
                    key={item.id}
                    item={item}
                    selected={item.id === selectedId}
                    query={trimmed}
                    joining={join.isPending && join.variables === item.id}
                    onJoin={() => join.mutate(item.id)}
                  />
                ))}
              </CommandGroup>
            )}
            {!showGroup && (!people || errorState) && (
              <div className="flex h-36 flex-col justify-center px-3">
                {errorState ?? (
                  <div className="space-y-1 text-center text-sm">
                    <p className="font-medium wrap-anywhere">{title}</p>
                    {hint && <p className="text-muted-foreground">{hint}</p>}
                  </div>
                )}
              </div>
            )}
            {hasItems && hasMore && (
              <div className="px-2 pb-2 text-center">
                <PendingButton
                  variant="ghost"
                  size="sm"
                  pending={results.isFetchingNextPage}
                  disabled={results.isFetching}
                  onClick={() => void results.fetchNextPage()}
                >
                  Show more
                </PendingButton>
              </div>
            )}
            {hasItems && (
              <div
                aria-hidden="true"
                className="pointer-events-none sticky bottom-0 -mt-4 h-4 bg-linear-to-t from-popover to-transparent"
              />
            )}
          </CommandList>
        </TabsContent>
      </Tabs>
      <footer className="hidden shrink-0 items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground md:flex">
        <span className="min-w-0 flex-1 truncate tabular-nums">
          {loading
            ? "Searching…"
            : `${items.length}${hasMore ? "+" : ""} ${items.length === 1 && !hasMore ? "result" : "results"}`}
        </span>
        <span aria-hidden="true" className="hidden shrink-0 items-center gap-4 md:flex">
          <Hint keys={["↑", "↓"]} label="Navigate" />
          <Hint keys={["↵"]} label="Open" />
          <Hint keys={[desktopPlatform() === "darwin" ? "⌃" : "Ctrl", "Tab"]} label="Switch type" />
          <Hint keys={["Esc"]} label="Close" />
        </span>
      </footer>
    </section>
  );
}
