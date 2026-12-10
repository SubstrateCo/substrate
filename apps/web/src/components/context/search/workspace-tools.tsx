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
import { Command, CommandInput } from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
// The results load when search first opens, not with the workspace shell.
import { LazyWorkspaceSearch } from "@/components/workspace/lazy-surfaces";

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
  const [handledRequest, setHandledRequest] = useState(openRequest);
  if (openRequest !== handledRequest) {
    setHandledRequest(openRequest);
    setPanel({ locationKey, open: true });
    setQuery("");
  }
  const input = useRef<HTMLInputElement>(null);
  const closeAfterNavigation = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeAfterNavigation.current), []);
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
        // oxlint-disable-next-line shadcn/no-restyle -- The design contract requires keyboard-opened palettes to have no animation.
        className="animate-none overflow-hidden data-open:animate-none data-closed:animate-none"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
        onClickCapture={(event) => {
          const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
          if (!link) return;
          clearTimeout(closeAfterNavigation.current);
          closeAfterNavigation.current = setTimeout(() => setOpen(false));
        }}
      >
        <DialogTitle className="sr-only">Search workspace</DialogTitle>
        <Command shouldFilter={false} label="Search workspace">
          <div className="border-b p-3">
            <CommandInput
              ref={input}
              aria-label="Search workspace"
              placeholder="Search workspace"
              value={query}
              onValueChange={setQuery}
            >
              <Kbd>Esc</Kbd>
            </CommandInput>
          </div>
          <div data-workspace-search-results className="min-h-0 overflow-y-auto">
            <Suspense fallback={null}>
              <LazyWorkspaceSearch
                key={request?.id ?? 0}
                organizationId={organizationId}
                userId={userId}
                initialKind={request?.kind}
                query={query}
                onClose={() => setOpen(false)}
              />
            </Suspense>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
