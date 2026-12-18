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
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageTabBar } from "@/components/layout/page-layout";
import { useDirectMessageTargets } from "@/components/messaging/workspace/use-direct-message-targets";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { desktopPlatform } from "@/lib/desktop/bridges";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useSearchLauncher } from "@/queries/context/launcher";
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
  const kinds: SearchKind[] = apps.enabled("tasks")
    ? ["all", "task", "project", "message", "channel"]
    : ["all", "message", "channel"];
  const kind = kinds.includes(selectedKind) ? selectedKind : "all";
  const trimmed = query.trim();
  const targets = useDirectMessageTargets(organizationId, userId, kind === "all" && !!trimmed);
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
  const client = useQueryClient();
  const search = useSearchDebounce(trimmed, organizationId);
  const join = useJoinSearchConversation({ organizationId, query: trimmed, kind });
  const pages = searchPagesOptions({ organizationId, query: trimmed, kind });
  const cached = client.getQueryState(pages.queryKey)?.data !== undefined;
  const pending = !!trimmed && search.pending && !cached;
  const launcher = !trimmed && kind !== "channel";
  const suggestions = useSearchLauncher(organizationId, kind);
  const results = useInfiniteQuery({ ...pages, enabled: apps.ready && !launcher && !pending });
  const hits = launcher ? suggestions : (resourceState(results).data?.pages.flat() ?? []);
  const items = searchResultItems(pending ? [] : hits, organizationId, apps);
  const loading = !launcher && (pending || results.isPending);
  const error = launcher || pending ? null : results.error;
  const hasMore = !launcher && !pending && results.hasNextPage;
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
  const onRetry = () => {
    if (!pending) void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch());
  };
  const browsing = kind === "channel" && !trimmed;
  const showPeople = kind === "all" && people.length > 0;
  let heading = trimmed ? "Results" : "Jump to";
  if (browsing) heading = "Browse channels";
  let emptyTitle = trimmed ? `No results for “${trimmed}”` : "Type to search your workspace";
  if (browsing) emptyTitle = "No channels yet";
  const errorState = (
    <ErrorState variant="compact" title="Couldn’t search workspace" onRetry={onRetry} />
  );
  const showGroup = items.length > 0 || (loading && !error);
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
        <TabsContent value={kind}>
          <CommandList label="Search results">
            {error && items.length > 0 && <div className="px-3">{errorState}</div>}
            {showPeople && (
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
            )}
            {showGroup ? (
              <CommandGroup heading={heading}>
                {!items.length && <SearchResultLoading browsing={browsing} />}
                {items.map((item) => (
                  <SearchResult
                    key={item.id}
                    item={item}
                    selected={item.id === selectedId}
                    query={trimmed}
                    joining={join.isPending && join.variables === item.id}
                    onJoin={() =>
                      join.mutate(item.id, {
                        onError: (err) =>
                          toast.error(
                            actionErrorMessage(
                              err,
                              "We couldn’t join the channel. Please try again.",
                            ),
                          ),
                      })
                    }
                  />
                ))}
              </CommandGroup>
            ) : (
              (!showPeople || error) && (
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
              )
            )}
            {items.length > 0 && hasMore && (
              <div className="px-2 pb-2 text-center">
                <PendingButton
                  variant="ghost"
                  size="sm"
                  pending={results.isFetchingNextPage}
                  onClick={() => {
                    if (!results.isFetching) void results.fetchNextPage();
                  }}
                >
                  Show more
                </PendingButton>
              </div>
            )}
            {items.length > 0 && (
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
