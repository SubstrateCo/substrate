import type { ReactNode } from "react";

import { pageSpacing } from "./page-spacing";
import { Input } from "@/components/ui/input";
import { cva } from "class-variance-authority";

const toolbarVariants = cva("flex shrink-0 flex-wrap items-center gap-2", {
  variants: {
    variant: {
      content: "",
      page: [pageSpacing.inline, "border-b py-2"],
      pane: "border-b px-4 py-2",
    },
  },
});

type PageToolbarSearch = {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
};

export function PageToolbar({
  variant = "content",
  label,
  search,
  filters,
  actions,
  children,
}: {
  variant?: "content" | "page" | "pane";
  label?: string;
  search?: PageToolbarSearch;
  filters?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      data-slot="page-toolbar"
      role={label ? "toolbar" : undefined}
      aria-label={label}
      className={toolbarVariants({ variant })}
    >
      {search && (
        <div className="flex w-full min-w-0 flex-1 basis-32 sm:w-72 sm:flex-none sm:basis-auto">
          <Input
            type="search"
            aria-label={search.label}
            placeholder={search.placeholder ?? search.label}
            value={search.value}
            maxLength={search.maxLength ?? 200}
            onChange={(event) => search.onChange(event.target.value)}
          />
        </div>
      )}
      {filters}
      {children}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
