import { useHotkey } from "@tanstack/react-hotkeys";
import { useLocation } from "@tanstack/react-router";

import { Suspense, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import type { SearchKind } from "./workspace-search";
import {
  useWorkspaceSearch,
  WorkspaceSearchContext,
  type SearchRequest,
} from "./workspace-search-request";
import { DesktopTitleBarContent } from "@/components/desktop/desktop-frame";
import { appHotkeys } from "@/components/shortcuts/app-hotkeys";
import { ShortcutKeys } from "@/components/shortcuts/shortcut-keys";
import { useShortcut } from "@/components/shortcuts/use-shortcut";
import { Command, CommandInput } from "@/components/ui/command";
// The results load when search first opens, not with the workspace shell.
import { LazyWorkspaceSearch } from "@/components/workspace/lazy-surfaces";
import { desktopPlatform } from "@/lib/desktop/bridges";
import { cn } from "cn";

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
  const { request, setLocalSearchTarget } = useWorkspaceSearch();
  const openRequest = request?.id;
  const [panel, setPanel] = useState({ locationKey, open: false });
  const open = panel.locationKey === locationKey && panel.open;
  if (panel.locationKey !== locationKey) setPanel({ locationKey, open: false });
  function setOpen(value: boolean) {
    setPanel({ locationKey, open: value });
  }
  const [query, setQuery] = useState("");
  const [focusRequest, setFocusRequest] = useState(0);
  const [handledRequest, setHandledRequest] = useState(openRequest);
  if (openRequest !== handledRequest) {
    setHandledRequest(openRequest);
    setPanel({ locationKey, open: true });
    setQuery("");
    setFocusRequest((value) => value + 1);
  }
  const input = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const closeAfterNavigation = useRef<number | undefined>(undefined);
  const desktop = !!desktopPlatform();
  const searchHotkey = useShortcut("search.open");
  function close() {
    setOpen(false);
    setFocusRequest((value) => value + 1);
  }
  useEffect(() => {
    if (focusRequest) {
      const local = container.current?.querySelector<HTMLButtonElement>(
        "[data-open-workspace-search]",
      );
      if (local?.offsetWidth) local.focus();
      else if (input.current?.offsetWidth) input.current.focus();
      else document.querySelector<HTMLElement>("[data-workspace-search-trigger]")?.focus();
    }
  }, [focusRequest]);
  const onPointerDown = useEffectEvent((event: PointerEvent) => {
    if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
  });
  const closeAfterResultLinkNavigates = useEffectEvent((event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link || !results.current?.contains(link)) return;
    window.clearTimeout(closeAfterNavigation.current);
    closeAfterNavigation.current = window.setTimeout(() => setOpen(false));
  });
  useEffect(() => {
    const dismiss = (event: PointerEvent) => onPointerDown(event);
    const captureResultLinkClick = (event: MouseEvent) => closeAfterResultLinkNavigates(event);
    const search = container.current;
    document.addEventListener("pointerdown", dismiss);
    search?.addEventListener("click", captureResultLinkClick, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      search?.removeEventListener("click", captureResultLinkClick, true);
      window.clearTimeout(closeAfterNavigation.current);
    };
  }, []);
  useHotkey(
    appHotkeys["search.open"],
    () => {
      setOpen(true);
      setFocusRequest((value) => value + 1);
    },
    { ignoreInputs: false },
  );
  useHotkey("Escape", close, {
    enabled: open,
    target: window,
    ignoreDefaultPrevented: true,
    ignoreInputs: false,
    preventDefault: true,
    stopPropagation: false,
  });
  return (
    <DesktopTitleBarContent>
      <div
        ref={container}
        data-workspace-search
        className={cn(
          "group/search-host md:[&_[data-slot=command-input-wrapper]]:h-7 md:[&_[data-slot=command-input-wrapper]]:rounded-md md:[&_[data-slot=command-input-wrapper]]:border-rail-foreground/12 md:[&_[data-slot=command-input-wrapper]]:bg-surface/65 md:[&_[data-slot=command-input-wrapper]]:px-2 md:[&_[data-slot=command-input-wrapper]]:shadow-none md:dark:[&_[data-slot=command-input-wrapper]]:bg-popover md:[&_[data-slot=command-input]]:text-xs md:[&_[data-slot=command]]:bg-transparent",
          desktop
            ? "relative z-10 min-w-0 text-sm font-normal text-foreground max-md:[&_[data-slot=command-input-wrapper]]:h-7 max-md:[&_[data-slot=command-input-wrapper]]:rounded-md max-md:[&_[data-slot=command-input-wrapper]]:border-rail-foreground/12 max-md:[&_[data-slot=command-input-wrapper]]:bg-surface/65 max-md:[&_[data-slot=command-input-wrapper]]:px-2 max-md:[&_[data-slot=command-input-wrapper]]:shadow-none max-md:dark:[&_[data-slot=command-input-wrapper]]:bg-popover max-md:[&_[data-slot=command-input]]:text-xs max-md:[&_[data-slot=command]]:bg-transparent"
            : cn(
                "relative z-30 shrink-0 border-b bg-sidebar px-4 py-2 text-sm font-normal text-foreground md:h-10 md:content-center md:py-0",
                // Phones open search from the bottom navigation, so the bar shows only while search is open.
                open
                  ? "max-md:fixed max-md:inset-0 max-md:z-40 max-md:border-b-0 max-md:pt-safe-2"
                  : "max-md:hidden",
              ),
        )}
      >
        <div ref={setLocalSearchTarget} hidden={open} className="empty:hidden" />
        <div
          className={cn(
            "relative mx-auto max-w-2xl",
            !open && "group-has-data-local-search/search-host:hidden",
          )}
        >
          <Command shouldFilter={false} label="Search workspace">
            <CommandInput
              ref={input}
              aria-label="Search workspace"
              placeholder="Search workspace"
              value={query}
              aria-expanded={open}
              onClick={() => setOpen(true)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && open) {
                  event.preventDefault();
                  event.stopPropagation();
                  close();
                }
                if (event.key === "ArrowDown" || event.key === "Enter") setOpen(true);
              }}
              onValueChange={(value) => {
                setQuery(value);
                setOpen(true);
              }}
            >
              {searchHotkey && (
                <ShortcutKeys hotkey={searchHotkey} labelled className="max-sm:hidden" />
              )}
            </CommandInput>
            {open && (
              <div
                ref={results}
                data-workspace-search-results
                className={
                  desktop
                    ? "absolute top-full left-1/2 mt-2 w-search-panel -translate-x-1/2 overflow-hidden rounded-xl border bg-popover shadow-floating max-[400px]:fixed max-[400px]:top-(--desktop-title-bar-height)"
                    : "absolute inset-x-0 top-full mt-2 overflow-hidden rounded-xl border bg-popover shadow-floating"
                }
              >
                <Suspense fallback={null}>
                  <LazyWorkspaceSearch
                    key={request?.id ?? 0}
                    organizationId={organizationId}
                    userId={userId}
                    initialKind={request?.kind}
                    query={query}
                    onClose={close}
                  />
                </Suspense>
              </div>
            )}
          </Command>
        </div>
      </div>
    </DesktopTitleBarContent>
  );
}
