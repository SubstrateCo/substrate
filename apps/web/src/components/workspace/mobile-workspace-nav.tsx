import { Link, useLocation, type LinkProps } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { notificationsApp, workspaceApps, type WorkspaceAppId } from "./workspace-apps";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "cn";
import { Contact, LayoutGrid, Search, Settings } from "lucide-react";

type AppBadge = { unread: boolean; unreadLabel?: string; dotTone?: "primary" | "warning" };
type App = (typeof workspaceApps)[number];

function Destination({
  app,
  label = app.label,
  badge,
  onSelect,
  search,
}: {
  app: {
    label: string;
    to: NonNullable<LinkProps["to"]>;
    icon: App["icon"];
  };
  label?: string;
  badge?: AppBadge;
  onSelect?: () => void;
  search?: LinkProps["search"];
}) {
  const Icon = app.icon;
  return (
    <Button variant="rail" size="selection" className="min-w-0 flex-1 flex-col" asChild>
      <Link
        to={app.to}
        search={search}
        activeOptions={{ includeSearch: false }}
        activeProps={{ "aria-current": "page" }}
        aria-label={badge?.unread ? `${app.label}, ${badge.unreadLabel ?? "unread"}` : app.label}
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
        <span className="text-xs">{label}</span>
      </Link>
    </Button>
  );
}

export function MobileWorkspaceNav({
  apps,
  badges,
  hasUnreadNotifications,
  switcher,
  userMenu,
  updateIndicator,
  workspaceName,
  onSearch,
}: {
  apps: readonly App[];
  badges: Partial<Record<WorkspaceAppId, AppBadge>>;
  hasUnreadNotifications: boolean;
  switcher: ReactNode;
  userMenu: ReactNode;
  updateIndicator?: ReactNode;
  workspaceName?: string;
  onSearch?: () => void;
}) {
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
  // Tapping the app you are in returns to its start, as phone tab bars do. Other apps reopen
  // where you left them.
  const searchFor = (to: string) => {
    if (to !== appPath) return destinations[`${workspaceId}:${to}`];
    return workspaceId ? { workspaceId } : {};
  };
  const primary = apps.filter(({ id }) => ["messages", "tasks", "agents"].includes(id));
  const secondaryActive =
    !primary.some((app) => pathname.startsWith(app.to)) &&
    !pathname.startsWith(notificationsApp.to);
  return (
    <nav
      aria-label="Apps"
      className="z-20 flex shrink-0 items-center border-t bg-rail pt-1 pb-safe-1 text-rail-foreground"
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
      {onSearch && (
        <Button
          variant="rail"
          size="selection"
          className="min-w-0 flex-1 flex-col"
          aria-label="Search"
          data-workspace-search-trigger
          onClick={onSearch}
        >
          <Search aria-hidden="true" className="size-5" />
          <span className="text-xs">Search</span>
        </Button>
      )}
      <Destination
        app={notificationsApp}
        label="Alerts"
        badge={{ unread: hasUnreadNotifications, unreadLabel: "unread notifications" }}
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
            <span className="text-xs">Apps</span>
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
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {switcher}
                <span className="truncate">{workspaceName ?? "Workspace"}</span>
              </div>
              <div className="flex items-center gap-2">{userMenu}</div>
            </div>
            <nav aria-label="All workspace apps" className="grid grid-cols-2 gap-2 @xs:grid-cols-3">
              {apps.map((app) => (
                <Destination
                  key={app.id}
                  app={app}
                  badge={badges[app.id]}
                  search={searchFor(app.to)}
                  onSelect={() => setOpen(false)}
                />
              ))}
              <Destination
                app={{ label: "Contacts", to: "/contacts", icon: Contact }}
                search={searchFor("/contacts")}
                onSelect={() => setOpen(false)}
              />
              <Destination
                app={notificationsApp}
                badge={{ unread: hasUnreadNotifications, unreadLabel: "unread notifications" }}
                search={searchFor(notificationsApp.to)}
                onSelect={() => setOpen(false)}
              />
            </nav>
            <Button variant="ghost" size="selection" className="justify-start" asChild>
              <Link to="/settings/user" onClick={() => setOpen(false)}>
                <Settings aria-hidden="true" />
                Settings
              </Link>
            </Button>
            {updateIndicator}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
