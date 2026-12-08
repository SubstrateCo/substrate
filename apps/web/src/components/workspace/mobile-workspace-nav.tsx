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
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { isExperimentalApp } from "@/components/workspace/apps/experimental-apps";
import { cn } from "cn";
import { LayoutGrid, Search, Settings } from "lucide-react";

export type AppBadge = { unread: boolean; unreadLabel?: string; dotTone?: "primary" | "warning" };
type App = (typeof workspaceApps)[number];

function Destination({
  app,
  label: labelProp,
  badge,
  onSelect,
  search,
  compact,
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
  compact?: boolean;
}) {
  // Not a default parameter: a default read from another prop stops the React Compiler.
  const label = labelProp ?? app.label;
  const experimental = app.id !== undefined && isExperimentalApp(app.id);
  const accessibleLabel = experimental ? `${label} (Experimental)` : label;
  const Icon = app.icon;
  return (
    <Button variant="rail" size="selection" className="min-w-0 flex-1 flex-col text-center" asChild>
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
        <span
          className={cn(
            "mt-1 text-xs",
            !(compact && ["Chat", "Agents", "Tasks", "Inbox"].includes(label)) && "w-full truncate",
          )}
        >
          {label}
        </span>
        {experimental && <Tag size="sm">Experimental</Tag>}
      </Link>
    </Button>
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
  /** Shows Search in the phone navigation. The Electron title bar keeps its own search field. */
  searchable: boolean;
}) {
  const workspaceSearch = useWorkspaceSearch();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const { pathname } = location;
  const [destinations, setDestinations] = useState<Record<string, LinkProps["search"]>>({});
  const [previousLocation, setPreviousLocation] = useState(location);
  const workspaceId = String(location.search.workspaceId ?? "");
  const appPath = `/${pathname.split("/")[1]}`;
  if (previousLocation !== location) {
    setPreviousLocation(location);
    const previousAppPath = `/${previousLocation.pathname.split("/")[1]}`;
    const previousWorkspace = String(previousLocation.search.workspaceId ?? "");
    setDestinations((previous) => ({
      ...previous,
      [`${previousWorkspace}:${previousAppPath}`]: previousLocation.search,
    }));
  }
  // Reopen other apps where they were left; tapping the current app returns to its start.
  const searchFor = (to: string) => {
    if (to !== appPath) return destinations[`${workspaceId}:${to}`] ?? { workspaceId };
    return { workspaceId };
  };
  const appSearch = { workspaceId };
  const primary = ["messages", "agents", "tasks"].flatMap((id) =>
    apps.filter((app) => app.id === id),
  );
  const openSearch = () => {
    setOpen(false);
    workspaceSearch.openSearch("all");
  };
  const searchButton = (inSheet: boolean) =>
    searchable && (
      <Button
        variant="rail"
        size="selection"
        className={inSheet ? "min-w-0 flex-col" : "min-w-0 flex-1 flex-col"}
        aria-label="Search"
        data-workspace-search-trigger
        onClick={openSearch}
      >
        <Search aria-hidden="true" className="size-5" />
        <span className="mt-1 text-xs">Search</span>
      </Button>
    );
  const secondaryActive =
    !primary.some((app) => pathname.startsWith(app.to)) &&
    !pathname.startsWith(notificationsApp.to);
  return (
    <nav
      aria-label="Apps"
      className="z-20 flex shrink-0 items-center border-t bg-rail pb-safe-0 text-rail-foreground"
    >
      {primary.map((app) => (
        <Destination
          key={app.id}
          app={app}
          label={app.id === "messages" ? "Chat" : app.label}
          compact
          badge={badges[app.id]}
          search={searchFor(app.to)}
        />
      ))}
      {searchButton(false)}

      <Destination
        app={notificationsApp}
        label="Inbox"
        compact
        badge={inboxBadge}
        search={searchFor(notificationsApp.to)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button
            variant="rail"
            size="selection"
            className="min-w-0 flex-1 flex-col"
            aria-label="All apps"
            aria-current={secondaryActive ? "page" : undefined}
          >
            <LayoutGrid aria-hidden="true" className="size-5" />
            <span className="mt-1 text-xs">Apps</span>
          </Button>
        </DialogTrigger>
        <DialogContent
          ref={dialog}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            dialog.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Apps</DialogTitle>
          </DialogHeader>
          {/* One shrinkable column keeps a long workspace or account name from widening the sheet. */}
          <DialogBody className="@container grid-cols-1">
            <div className="flex items-center justify-between gap-3 border-b pb-4">
              <div className="min-w-0 flex-1 [&>div]:w-full">{switcher}</div>
              <div className="flex items-center gap-2">{userMenu}</div>
            </div>
            <nav
              aria-label="All workspace apps"
              className="grid grid-cols-2 gap-2 @3xs:grid-cols-3"
            >
              {searchButton(true)}

              {apps.map((app) => (
                <Destination
                  key={app.id}
                  app={app}
                  badge={badges[app.id]}
                  search={appSearch}
                  onSelect={() => setOpen(false)}
                />
              ))}
              <Destination app={contactsApp} search={appSearch} onSelect={() => setOpen(false)} />
              <Destination
                app={notificationsApp}
                badge={inboxBadge}
                search={appSearch}
                onSelect={() => setOpen(false)}
              />
            </nav>
            <DesktopUpdateRail />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="selection" className="w-full justify-start" asChild>
              <Link to="/settings/user" onClick={() => setOpen(false)}>
                <Settings aria-hidden="true" />
                Settings
              </Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
