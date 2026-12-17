import type { ReactNode } from "react";

import { PageToolbar, PageToolbarActions } from "@/components/layout/page-layout/page-body";
import { Input } from "@/components/ui/input";

type CollectionSearch = {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
};

/**
 * The toolbar every collection page shares: search first, then filters, then trailing view
 * controls. Keeping the order and the search width here stops pages from drifting apart.
 */
export function CollectionToolbar({
  search,
  filters,
  actions,
}: {
  search?: CollectionSearch;
  filters?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <PageToolbar>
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
      {actions && <PageToolbarActions>{actions}</PageToolbarActions>}
    </PageToolbar>
  );
}
