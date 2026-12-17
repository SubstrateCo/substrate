import type { AppId } from "@substrate/contracts/apps";

import { Link, useLocation, type LinkProps } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import {
  contactsApp,
  notificationsApp,
  workspaceApps,
  type WorkspaceAppId,
} from "./apps/workspace-apps";
import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { DesktopUpdateRail } from "@/components/desktop-updates/desktop-updates";
import { Tag } from "@/components/feedback/badges/tag";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { isExperimentalApp } from "@/components/workspace/apps/experimental-apps";
import { cn } from "cn";
import { ChevronRight, Hand, LayoutGrid, Search, Settings } from "lucide-react";

export type AppBadge = { unread: boolean; unreadLabel?: string; dotTone?: "primary" | "warning" };
type App = (typeof workspaceApps)[number];

function Destination({
  app,
  label: labelProp,
  badge,
  onSelect,
  search,
}: {
  app: {
    id?: AppId;
    label: string;
    to: NonNullable<LinkProps["to"]>;
    icon: App["icon"];
  };
  label?: string;
  badge?: AppBadge;
  onSelect?: () => void;
  search?: LinkProps["search"];
}) {
  // Not a default parameter: a default read from another prop stops the React Compiler.
  const label = labelProp ?? app.label;
  const experimental = app.id !== undefined && isExperimentalApp(app.id);
  const accessibleLabel = experimental ? `${label} (Experimental)` : label;
  const Icon = app.icon;
  return (
    <div className="grid min-w-0 flex-1 shrink-0 grid-cols-1">
      <Button variant="rail" size="selection" asChild>
        <Link
          to={app.to}
          search={search}
          activeOptions={{ includeSearch: false }}
          activeProps={{ "aria-current": "page" }}
          aria-label={
            badge?.unread ? `${accessibleLabel}, ${badge.unreadLabel ?? "unread"}` : accessibleLabel
          }
          title={accessibleLabel}
          onClick={onSelect}
        >
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
          <span className="flex w-full min-w-0 flex-col items-center gap-[inherit] text-center">
            <span className="relative">
              <Icon aria-hidden="true" className="size-5" />
              {badge?.unread && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute -top-0.5 -right-1 size-2 rounded-full ring-2 ring-rail",
                    badge.dotTone === "warning" ? "bg-warning" : "bg-primary",
                  )}
                />
              )}
            </span>
            <span className="mt-1 w-full truncate text-xs">{label}</span>
            {experimental && <Tag size="sm">Experimental</Tag>}
          </span>
        </Link>
      </Button>
    </div>
  );
}

export function MobileWorkspaceNav({
  apps,
  badges,
  inboxBadge,
  switcher,
  userMenu,
  searchable,
}: {
  apps: readonly App[];
  badges: Partial<Record<WorkspaceAppId, AppBadge>>;
  inboxBadge: AppBadge;
  switcher: ReactNode;
  userMenu: ReactNode;
  searchable: boolean;
}) {
  const workspaceSearch = useWorkspaceSearch();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const openingSearch = useRef(false);
  const location = useLocation();
  const { pathname } = location;
  const [destinations, setDestinations] = useState<Record<string, LinkProps["search"]>>({});
  const [previousLocation, setPreviousLocation] = useState(location);
  const workspaceId = location.search.workspaceId;
  const appPath = `/${pathname.split("/")[1]}`;
  if (previousLocation !== location) {
    setPreviousLocation(location);
    const previousAppPath = `/${previousLocation.pathname.split("/")[1]}`;
    const previousWorkspace = String(previousLocation.search.workspaceId ?? "");
    if (previousWorkspace) {
      // Record sheets are temporary overlays, not the app's place to return to.
      const { record: _record, ...search } = previousLocation.search;
      setDestinations((previous) => ({
        ...previous,
        [`${previousWorkspace}:${previousAppPath}`]: search,
      }));
    }
  }
  const searchFor = (to: string) => {
    if (to !== appPath) return destinations[`${workspaceId}:${to}`] ?? { workspaceId };
    return { workspaceId };
  };
  const primary = ["messages", "agents", "tasks"].flatMap((id) =>
    apps.filter((app) => app.id === id),
  );
  const openSearch = () => {
    openingSearch.current = true;
    setOpen(false);
    workspaceSearch.openSearch("all");
  };
  const searchButton = () =>
    searchable && (
      <div className="grid min-w-0 grid-cols-1">
        <Button variant="rail" size="selection" aria-label="Search workspace" onClick={openSearch}>
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
          <span className="flex min-w-0 flex-col items-center gap-[inherit]">
            <Search aria-hidden="true" className="size-5" />
            <span className="mt-1 text-xs">Search</span>
          </span>
        </Button>
      </div>
    );
  const secondaryActive =
    !primary.some((app) => pathname.startsWith(app.to)) &&
    !pathname.startsWith(notificationsApp.to);
  return (
    <nav
      data-slot="mobile-workspace-nav"
      aria-label="Apps"
      className="z-20 flex shrink-0 items-center border-t bg-rail pb-safe-0 text-rail-foreground"
    >
      {primary.map((app) => (
        <Destination
          key={app.id}
          app={app}
          label={app.id === "messages" ? "Chat" : app.label}
          badge={badges[app.id]}
          search={searchFor(app.to)}
        />
      ))}

      <Destination
        app={notificationsApp}
        label="Inbox"
        badge={inboxBadge}
        search={searchFor(notificationsApp.to)}
      />
      <Dialog
        open={open}
        onOpenChange={(next) => {
          openingSearch.current = false;
          setOpen(next);
        }}
      >
        <div className="grid min-w-0 flex-1 shrink-0 grid-cols-1">
          <DialogTrigger asChild>
            <Button
              variant="rail"
              size="selection"
              aria-label="All apps"
              aria-current={secondaryActive ? "page" : undefined}
            >
              {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
              <span className="flex min-w-0 flex-col items-center gap-[inherit]">
                <LayoutGrid aria-hidden="true" className="size-5" />
                <span className="mt-1 text-xs">Apps</span>
              </span>
            </Button>
          </DialogTrigger>
        </div>
        <DialogContent
          ref={dialog}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            dialog.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            // Search owns focus now; do not move it back to the Apps tab.
            if (openingSearch.current) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>Apps</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="@container grid grid-cols-1 gap-4">
              <div className="flex items-center justify-end gap-1 border-b pb-4">
                <div className="min-w-0 flex-1 [&>div]:w-full">{switcher}</div>
                <Button variant="ghost" size="selection" asChild>
                  <Link
                    to="/settings/user"
                    aria-label="Settings"
                    title="Settings"
                    onClick={() => setOpen(false)}
                  >
                    <Settings aria-hidden="true" className="size-5" />
                  </Link>
                </Button>
                {userMenu}
              </div>
              {workspaceId && badges.agents?.unread && apps.some((app) => app.id === "agents") && (
                <Button asChild variant="outline" size="selection">
                  <Link
                    to="/agents"
                    search={{ workspaceId, section: "needs-you" }}
                    onClick={() => setOpen(false)}
                  >
                    <Hand aria-hidden="true" className="text-warning-text" />
                    <span className="flex-1 text-left">Review agent requests</span>
                    <ChevronRight aria-hidden="true" />
                  </Link>
                </Button>
              )}
              <nav
                aria-label="All workspace apps"
                className="grid grid-cols-2 gap-2 @xs:grid-cols-3"
              >
                {searchButton()}

                {apps.map((app) => (
                  <Destination
                    key={app.id}
                    app={app}
                    label={app.id === "messages" ? "Chat" : app.label}
                    badge={badges[app.id]}
                    search={searchFor(app.to)}
                    onSelect={() => setOpen(false)}
                  />
                ))}
                <Destination
                  app={contactsApp}
                  search={searchFor(contactsApp.to)}
                  onSelect={() => setOpen(false)}
                />
                <Destination
                  app={notificationsApp}
                  badge={inboxBadge}
                  search={searchFor(notificationsApp.to)}
                  onSelect={() => setOpen(false)}
                />
              </nav>
              <DesktopUpdateRail />
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
