import { Link, type LinkProps } from "@tanstack/react-router";

import { PageSidebarGroupTitle } from "./page-sidebar";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";

export type SidebarNavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  link: LinkProps;
  current?: boolean;
};

type SidebarNavGroup = { label: string; items: readonly SidebarNavItem[] };

export function SidebarNav({
  label,
  listClassName,
  ...list
}: {
  label: string;
  /** Changes when the list turns from a row into a column, such as by a container's width. */
  listClassName?: string;
} & (
  | { items: readonly SidebarNavItem[]; groups?: never }
  | { groups: readonly SidebarNavGroup[]; items?: never }
)) {
  return (
    <nav aria-label={label} className="space-y-5">
      {list.groups ? (
        list.groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <PageSidebarGroupTitle>
              <span className="truncate">{group.label}</span>
            </PageSidebarGroupTitle>
            <SidebarNavList items={group.items} className={listClassName} />
          </div>
        ))
      ) : (
        <SidebarNavList items={list.items} className={listClassName} />
      )}
    </nav>
  );
}

function SidebarNavList({
  items,
  className,
}: {
  items: readonly SidebarNavItem[];
  className?: string;
}) {
  return (
    <ul className={cn("flex gap-0.5 overflow-x-auto md:flex-col", className)}>
      {items.map(({ key, label, icon: Icon, link, current }) => (
        <li key={key} className="grid shrink-0 grid-cols-1">
          <Button asChild variant="sidebar">
            <Link {...link} aria-current={current ? "page" : undefined}>
              {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
              <span className="flex w-full min-w-0 items-center gap-[inherit]">
                <Icon aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}
