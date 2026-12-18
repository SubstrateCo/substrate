import { Link, type LinkProps } from "@tanstack/react-router";

import { PageSidebarGroupTitle } from "./page-sidebar";
import { Button } from "@/components/ui/button";
import type { LucideIcon } from "lucide-react";

export type PageSidebarNavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  link: LinkProps;
  current?: boolean;
};

export type PageSidebarNavGroup = { label: string; items: readonly PageSidebarNavItem[] };

export function PageSidebarNav({
  label,
  ...list
}: {
  label: string;
} & (
  | { items: readonly PageSidebarNavItem[]; groups?: never }
  | { groups: readonly PageSidebarNavGroup[]; items?: never }
)) {
  return (
    <nav aria-label={label} className="space-y-5">
      {list.groups ? (
        list.groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <PageSidebarGroupTitle>
              <span className="truncate">{group.label}</span>
            </PageSidebarGroupTitle>
            <PageSidebarNavList items={group.items} />
          </div>
        ))
      ) : (
        <PageSidebarNavList items={list.items} />
      )}
    </nav>
  );
}

function PageSidebarNavList({ items }: { items: readonly PageSidebarNavItem[] }) {
  return (
    <ul className="flex gap-0.5 overflow-x-auto md:flex-col">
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
