import type { AppId } from "@substrate/contracts/apps";
import type { ShortcutId } from "@substrate/contracts/desktop/shortcuts";

import { Link, type LinkProps } from "@tanstack/react-router";

import { notificationsApp } from "./apps/workspace-apps";
import type { AppBadge, WorkspaceNavigationProps } from "./workspace-navigation";
import { DesktopUpdateRail } from "@/components/desktop-updates/desktop-updates";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { useWorkspaceSearch } from "@/components/search/workspace-search-request";
import { ShortcutKeys } from "@/components/shortcuts/shortcut-keys";
import { ariaKeyShortcuts, useShortcut } from "@/components/shortcuts/use-shortcut";
import { Button } from "@/components/ui/button";
import { isExperimentalApp } from "@/components/workspace/apps/experimental-apps";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import { FlaskConical, Search } from "lucide-react";

export function DesktopWorkspaceNav({
  apps,
  badges,
  inboxBadge,
  switcher,
  userMenu,
  searchable,
}: WorkspaceNavigationProps) {
  return (
    <nav
      aria-label="Apps"
      className="z-20 flex min-h-0 w-full shrink-0 items-center gap-2 bg-rail px-2 pt-2 pb-safe-2 text-rail-foreground md:w-14 md:flex-col md:gap-3 md:overflow-x-hidden md:overflow-y-auto md:px-0 md:py-3 [&>*]:shrink-0"
    >
      {switcher}
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-contain md:contents">
        {apps.map(({ id, ...app }) => (
          <WorkspaceAppButton key={id} {...app} {...badges[id]} id={id} />
        ))}
        <div className="ml-auto flex shrink-0 items-center gap-2 md:mt-auto md:ml-0 md:flex-col md:gap-3">
          {searchable && <WorkspaceSearchButton />}
          <DesktopUpdateRail />
          <WorkspaceAppButton {...notificationsApp} {...inboxBadge} />
        </div>
      </div>
      {userMenu}
    </nav>
  );
}

function WorkspaceAppButton({
  id,
  label,
  icon: Icon,
  to,
  shortcut,
  unread = false,
  unreadLabel = "unread notifications",
  dotTone = "primary",
}: {
  id?: AppId;
  label: string;
  icon: LucideIcon;
  to: NonNullable<LinkProps["to"]>;
  shortcut: ShortcutId;
  unread?: boolean;
  unreadLabel?: string;
  dotTone?: AppBadge["dotTone"];
}) {
  const hotkey = useShortcut(shortcut);
  const experimental = id !== undefined && isExperimentalApp(id);
  const accessibleLabel = experimental ? `${label} (Experimental)` : label;
  return (
    <ActionTooltip
      label={
        <>
          {accessibleLabel}
          {hotkey && <ShortcutKeys hotkey={hotkey} />}
        </>
      }
      side="right"
    >
      <Button variant="rail" size="icon" asChild>
        <Link
          to={to}
          activeOptions={{ includeSearch: false }}
          activeProps={{ "aria-current": "page" }}
          aria-label={unread ? `${accessibleLabel}, ${unreadLabel}` : accessibleLabel}
          aria-keyshortcuts={hotkey ? ariaKeyShortcuts(hotkey) : undefined}
          className="relative"
        >
          <Icon className="size-4" />
          {experimental && (
            <FlaskConical aria-hidden="true" className="absolute right-0.5 bottom-0.5 size-2.5" />
          )}
          {unread && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-2 right-2 size-2 rounded-full ring-2 ring-rail",
                dotTone === "warning" ? "bg-warning" : "bg-primary",
              )}
            />
          )}
        </Link>
      </Button>
    </ActionTooltip>
  );
}

function WorkspaceSearchButton() {
  const search = useWorkspaceSearch();
  const hotkey = useShortcut("search.open");
  return (
    <ActionTooltip
      label={
        <>
          Search
          {hotkey && <ShortcutKeys hotkey={hotkey} />}
        </>
      }
      side="right"
    >
      <Button
        variant="rail"
        size="icon"
        aria-label="Search"
        aria-keyshortcuts={hotkey ? ariaKeyShortcuts(hotkey) : undefined}
        onClick={() => search.openSearch("all")}
      >
        <Search aria-hidden="true" className="size-4" />
      </Button>
    </ActionTooltip>
  );
}
