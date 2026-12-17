import { useHotkey } from "@tanstack/react-hotkeys";
import { useLocation } from "@tanstack/react-router";

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import type { SearchKind } from "./workspace-search";
import {
  useWorkspaceSearch,
  WorkspaceSearchContext,
  type SearchRequest,
} from "./workspace-search-request";
import { appHotkeys } from "@/components/shortcuts/app-hotkeys";
import { Button } from "@/components/ui/button";
import { Command, CommandInput } from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { LazyWorkspaceSearch, loadWorkspaceSearch } from "@/components/workspace/lazy-surfaces";
import { History, X } from "lucide-react";

export function WorkspaceSearchProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<SearchRequest>();
  const [localSearchTarget, setLocalSearchTarget] = useState<HTMLDivElement | null>(null);
  const value = {
    request,
    localSearchTarget,
    setLocalSearchTarget,
    openSearch: (kind: SearchKind) =>
      setRequest((current) => ({ id: (current?.id ?? 0) + 1, kind })),
  };
  return <WorkspaceSearchContext value={value}>{children}</WorkspaceSearchContext>;
}

export function WorkspaceTools({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const locationKey = useLocation({
    select: (location) => `${location.pathname}#${location.state.__TSR_index}`,
  });
  const { request } = useWorkspaceSearch();
  const openRequest = request?.id;
  const [panel, setPanel] = useState({ locationKey, open: false });
  const open = panel.locationKey === locationKey && panel.open;
  if (panel.locationKey !== locationKey) setPanel({ locationKey, open: false });
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SearchKind>("all");
  const [lastSearch, setLastSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [handledRequest, setHandledRequest] = useState(openRequest);
  if (openRequest !== handledRequest) {
    setHandledRequest(openRequest);
    setPanel({ locationKey, open: true });
    setQuery("");
    setKind(request?.kind ?? "all");
  }
  const input = useRef<HTMLInputElement>(null);
  const closeAfterNavigation = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeAfterNavigation.current), []);
  useEffect(() => {
    if (typeof window.requestIdleCallback === "undefined") return;
    const idle = window.requestIdleCallback(() => {
      void loadWorkspaceSearch().catch(() => {});
    });
    return () => window.cancelIdleCallback(idle);
  }, []);
  function setOpen(value: boolean) {
    setPanel({ locationKey, open: value });
  }
  useHotkey(
    appHotkeys["search.open"],
    () => {
      setOpen(true);
      input.current?.focus();
    },
    { ignoreInputs: false },
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        size="lg"
        showCloseButton={false}
        aria-describedby={undefined}
        data-workspace-search
        layout="palette"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
        onClickCapture={(event) => {
          const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
          if (!link) return;
          if (query.trim()) setLastSearch(query.trim());
          clearTimeout(closeAfterNavigation.current);
          closeAfterNavigation.current = setTimeout(() => setOpen(false));
        }}
      >
        <div className="sr-only">
          <DialogTitle>Search workspace</DialogTitle>
        </div>
        <div className="grid min-h-0 max-md:h-128">
          <Command
            shouldFilter={false}
            label="Search workspace"
            onValueChange={setSelectedId}
            viewport="fill"
            touchTarget="medium"
          >
            <div className="flex shrink-0 items-center gap-1 border-b p-3">
              <div className="min-w-0 flex-1">
                <CommandInput
                  ref={input}
                  aria-label="Search workspace"
                  placeholder="Search workspace"
                  enterKeyHint="search"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={query}
                  onValueChange={setQuery}
                >
                  <span className="hidden md:inline-flex">
                    <Kbd>Esc</Kbd>
                  </span>
                </CommandInput>
              </div>
              {query && (
                <span className="flex shrink-0 md:hidden">
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label="Clear search"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setQuery("");
                      input.current?.focus();
                    }}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </span>
              )}
              <span className="flex shrink-0 md:hidden">
                <Button variant="ghost" size="selection" onClick={() => setOpen(false)}>
                  Close
                </Button>
              </span>
            </div>
            {!query && lastSearch && request?.kind === "all" && (
              <div className="flex shrink-0 items-center border-b px-2 md:hidden">
                <span className="grid min-w-0 flex-1 shrink-0 grid-cols-1">
                  <Button
                    variant="ghost"
                    size="selection"
                    aria-label={`Repeat search: ${lastSearch}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setQuery(lastSearch);
                      input.current?.focus();
                    }}
                  >
                    <History aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-left">{lastSearch}</span>
                  </Button>
                </span>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label="Forget last search"
                  onClick={() => setLastSearch("")}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            )}
            <div
              data-workspace-search-results
              className="min-h-0 overflow-y-auto max-md:flex max-md:flex-1 max-md:flex-col"
            >
              <Suspense fallback={null}>
                <LazyWorkspaceSearch
                  key={request?.id ?? 0}
                  organizationId={organizationId}
                  userId={userId}
                  kind={kind}
                  onKindChange={setKind}
                  query={query}
                  selectedId={selectedId}
                  onClose={() => setOpen(false)}
                />
              </Suspense>
            </div>
          </Command>
        </div>
      </DialogContent>
    </Dialog>
  );
}
