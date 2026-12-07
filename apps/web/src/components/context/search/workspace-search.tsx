import type { ContextSearchKind } from "@substrate/contracts/context/input";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useHotkeys } from "@tanstack/react-hotkeys";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useLayoutEffect, useRef, useState } from "react";

import {
  personSearchMatches,
  searchResultItems,
  type PersonSearchMatch,
} from "./results/search-items";
import { ChannelSearchResult, SearchResult, SearchResultLoading } from "./results/search-result";
import { searchRowClass, SearchRowFrame } from "./results/search-row";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { desktopPlatform } from "@/lib/desktop/bridges";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { searchPagesOptions, useJoinSearchConversation } from "@/queries/context/search";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { toast } from "sonner";

const kindLabels = {
  all: "All",
  task: "Tasks",
  project: "Projects",
  message: "Messages",
  channel: "Channels",
} as const satisfies Partial<Record<ContextSearchKind, string>>;
export type SearchKind = keyof typeof kindLabels;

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

export function WorkspaceSearch({
  organizationId,
  userId,
  initialKind = "all",
  query,
  onClose,
}: {
  organizationId: string;
  userId: string;
  initialKind?: SearchKind;
  query: string;
  onClose: () => void;
}) {
  const apps = useOrganizationApps();
  const targets = useDirectMessageTargets(organizationId, userId);
  const directMessage = useDirectMessage(organizationId);
  const navigate = useNavigate();
  const people = personSearchMatches(query, targets.people, targets.agents);
  const openDirectMessage = (match: PersonSearchMatch) => {
    if (directMessage.isPending) return;
    directMessage.mutate(
      match.kind === "agent" ? { agentIds: [match.agent.id] } : { emails: [match.person.email] },
      {
        onSuccess: ({ id }) => {
          onClose();
          void navigate(messageLink(organizationId, id));
        },
        onError: (error) =>
          toast.error(actionErrorMessage(error, "We couldn’t open this conversation. Try again.")),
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
  const kinds: SearchKind[] = apps.enabled("tasks")
    ? ["all", "task", "project", "message", "channel"]
    : ["all", "message", "channel"];
  const [selectedKind, setKind] = useState<SearchKind>(initialKind);
  const kind = kinds.includes(selectedKind) ? selectedKind : "all";
  const search = useSearchDebounce(query, JSON.stringify([organizationId, kind]));
  const join = useJoinSearchConversation({ organizationId, query: search.query, kind });
  const pages = searchPagesOptions({ organizationId, query: search.query, kind });
  const results = useInfiniteQuery({ ...pages, enabled: apps.ready && !search.pending });
  const items = searchResultItems(
    search.pending ? [] : (resourceState(results).data?.pages.flat() ?? []),
    organizationId,
    apps,
  );
  const loading = search.pending || results.isPending;
  const error = search.pending ? null : results.error;
  const hasMore = !search.pending && results.hasNextPage;
  const panel = useRef<HTMLElement>(null);
  const [panelTop, setPanelTop] = useState(0);
  const isMac = desktopPlatform() === "darwin";
  useLayoutEffect(() => {
    const measure = () => setPanelTop(panel.current?.getBoundingClientRect().top ?? 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const reveal = () => {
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
  const onRetry = () => {
    if (!search.pending)
      void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch());
  };
  // People and agents that match the search. Choosing one opens your direct message with them.
  const peopleResults = kind === "all" && people.length > 0 && (
    <CommandGroup heading="People">
      {people.map((match) => (
        <SearchRowFrame key={match.item.id}>
          <CommandItem
            value={`person-${match.item.id}`}
            aria-label={`Message ${match.item.name}`}
            aria-busy={pendingId === match.item.id || undefined}
            disabled={!!pendingId}
            onSelect={() => openDirectMessage(match)}
            // oxlint-disable-next-line shadcn/require-static-classes -- The shared classes match the other search rows.
            className={searchRowClass}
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
        </SearchRowFrame>
      ))}
    </CommandGroup>
  );
  const trimmed = query.trim();
  const browsing = kind === "channel" && !trimmed;
  let heading = trimmed ? "Results" : "Jump to";
  if (browsing) heading = "Browse channels";
  const errorState = (
    <ErrorState variant="compact" title="Couldn’t search workspace" onRetry={onRetry} />
  );
  let emptyTitle = trimmed ? `No results for “${trimmed}”` : "Nothing here yet";
  if (browsing) emptyTitle = "No channels yet";
  let list = (
    <>
      {error && <div className="px-3">{errorState}</div>}
      {peopleResults}
      <CommandGroup heading={heading}>
        {items.map((item) =>
          item.kind === "channel" ? (
            <ChannelSearchResult
              key={item.id}
              item={item}
              joining={join.isPending && join.variables === item.id}
              onJoin={() =>
                join.mutate(item.id, {
                  onError: (error) =>
                    toast.error(
                      actionErrorMessage(error, "We couldn’t join the channel. Please try again."),
                    ),
                })
              }
            />
          ) : (
            <SearchResult key={item.id} item={item} query={trimmed} />
          ),
        )}
      </CommandGroup>
      {hasMore && (
        <div className="px-2 pb-2 text-center">
          <PendingButton
            variant="ghost"
            size="sm"
            pending={results.isFetchingNextPage}
            onClick={() => {
              if (!search.pending && !results.isFetching) void results.fetchNextPage();
            }}
          >
            Show more
          </PendingButton>
        </div>
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none sticky bottom-0 -mt-4 h-4 bg-linear-to-t from-popover to-transparent"
      />
    </>
  );
  if (loading && items.length === 0 && !error)
    list = (
      <>
        {peopleResults}
        <CommandGroup heading={heading}>
          <SearchResultLoading browsing={browsing} />
        </CommandGroup>
      </>
    );
  else if (items.length === 0)
    list = (
      <>
        {peopleResults}
        {(!peopleResults || error) && (
          <div className="flex h-36 flex-col justify-center px-3">
            {error ? (
              errorState
            ) : (
              <div className="space-y-1 text-center text-sm">
                <p className="font-medium wrap-anywhere">{emptyTitle}</p>
                {!browsing && trimmed && (
                  <p className="text-muted-foreground">
                    {kind === "all"
                      ? "Check the spelling or try fewer words."
                      : "Try All to search every type."}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </>
    );
  return (
    <section
      ref={panel}
      aria-label="Workspace search"
      className="flex h-96 max-h-(--panel-max-height) min-h-0 min-w-0 flex-col overflow-hidden bg-popover"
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
        value={kind}
        onValueChange={(value) => {
          const next = kinds.find((type) => type === value);
          if (next) setKind(next);
        }}
        className="min-h-0 flex-1"
      >
        <div className="shrink-0 overflow-x-auto border-b p-2">
          <TabsList
            className="min-h-14 sm:min-h-0"
            aria-label="Search type"
            aria-keyshortcuts="Control+Tab"
          >
            {kinds.map((type) => (
              <TabsTrigger
                key={type}
                value={type}
                data-search-kind={type}
                className="min-w-11 flex-none sm:min-w-0"
              >
                {kindLabels[type]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value={kind} className="flex min-h-0 flex-col">
          <CommandList label="Search results" className="max-h-none min-h-0 flex-1">
            {list}
          </CommandList>
        </TabsContent>
      </Tabs>
      <footer className="flex shrink-0 items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate tabular-nums">
          {loading ? (
            "Searching…"
          ) : (
            <>
              {items.length}
              {hasMore ? "+" : ""} {items.length === 1 && !hasMore ? "result" : "results"}
            </>
          )}
        </span>
        <span aria-hidden="true" className="hidden shrink-0 items-center gap-4 md:flex">
          <Hint keys={["↑", "↓"]} label="Navigate" />
          <Hint keys={["↵"]} label="Open" />
          <Hint keys={[isMac ? "⌃" : "Ctrl", "Tab"]} label="Switch type" />
          <Hint keys={["Esc"]} label="Close" />
        </span>
        <Button variant="ghost" size="selection" className="shrink-0 md:hidden" onClick={onClose}>
          Close
        </Button>
      </footer>
    </section>
  );
}
