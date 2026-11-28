import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Check, ChevronDown } from "lucide-react";

export type MobileSectionItem = {
  key: string;
  label: string;
  link: LinkProps;
  icon?: ReactNode;
  current?: boolean;
};

export function MobileSectionNav({
  label,
  current,
  items,
  actions,
}: {
  label: string;
  current: string;
  items: readonly MobileSectionItem[];
  actions?: ReactNode;
}) {
  return (
    <nav aria-label={label} className="flex shrink-0 items-center gap-2 border-b bg-surface px-3">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="selection"
            className="min-w-0 flex-1 justify-between"
            aria-label={`${label}: ${current}`}
          >
            <span className="truncate">{current}</span>
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-96 overflow-y-auto">
          {items.map((item) => (
            <DropdownMenuItem key={item.key} asChild>
              <Link {...item.link} aria-current={item.current ? "page" : undefined}>
                {item.icon}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.current && <Check aria-hidden="true" />}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {actions}
    </nav>
  );
}
