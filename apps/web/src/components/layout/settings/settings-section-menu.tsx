import { Link } from "@tanstack/react-router";

import { Fragment } from "react";

import type { PageSidebarNavItem } from "@/components/layout/page-layout/page-sidebar-nav";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Check, ChevronDown } from "lucide-react";

export function SettingsSectionMenu({
  groups,
}: {
  groups: readonly { label?: string; items: readonly PageSidebarNavItem[] }[];
}) {
  const current = groups.flatMap((group) => group.items).find((item) => item.current);
  return (
    <nav aria-label="Settings sections">
      <div className="grid min-w-0 grid-cols-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">
              <span className="min-w-0 flex-1 truncate text-left">
                Settings: {current?.label ?? "Choose section"}
              </span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {groups.map((group) => (
              <Fragment key={group.items[0]?.key ?? group.label}>
                {group.label && <DropdownMenuLabel>{group.label}</DropdownMenuLabel>}
                {group.items.map(({ key, label, icon: Icon, link, current: selected }) => (
                  <DropdownMenuItem key={key} asChild>
                    <Link {...link} aria-current={selected ? "page" : undefined}>
                      <Icon aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {selected && <Check aria-hidden="true" />}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </nav>
  );
}
