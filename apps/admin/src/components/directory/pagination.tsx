import { Fragment } from "react";

import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";

function paginationPages(pageIndex: number, pageCount: number): number[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index);
  const start = Math.max(1, Math.min(pageIndex - 1, pageCount - 4));
  return [0, start, start + 1, start + 2, pageCount - 1];
}

export function DirectoryPagination({
  total,
  offset,
  limit,
  onPage,
  name,
  disabled = false,
}: {
  total: number;
  offset: number;
  limit: number;
  onPage: (offset: number) => void;
  name: string;
  disabled?: boolean;
}) {
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const pageIndex = Math.min(Math.floor(offset / limit), pageCount - 1);
  const pages = paginationPages(pageIndex, pageCount);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-surface px-3 py-2">
      <p
        className="text-xs text-muted-foreground tabular-nums"
        aria-live="polite"
        aria-atomic="true"
      >
        {total === 0
          ? `0 ${name}`
          : `${Math.min(offset + 1, total)}–${Math.min(offset + limit, total)} of ${total} ${name}`}
      </p>
      {pageCount > 1 && (
        <nav aria-label={`${name} pagination`} className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || pageIndex === 0}
            onClick={() => onPage((pageIndex - 1) * limit)}
          >
            <ChevronLeft aria-hidden="true" data-icon="inline-start" />
            Previous
          </Button>
          <span className="px-2 text-xs text-muted-foreground sm:hidden">
            Page {pageIndex + 1} of {pageCount}
          </span>
          <div className="hidden items-center gap-1 sm:flex">
            {pages.map((page, index) => (
              <Fragment key={page}>
                {index > 0 && page - pages[index - 1]! > 1 && (
                  <span className="px-1 text-muted-foreground" aria-hidden="true">
                    …
                  </span>
                )}
                <Button
                  type="button"
                  variant={page === pageIndex ? "outline" : "ghost"}
                  size="sm"
                  aria-label={`Go to page ${page + 1}`}
                  aria-current={page === pageIndex ? "page" : undefined}
                  disabled={disabled}
                  onClick={() => onPage(page * limit)}
                >
                  {page + 1}
                </Button>
              </Fragment>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || pageIndex + 1 >= pageCount}
            onClick={() => onPage((pageIndex + 1) * limit)}
          >
            Next
            <ChevronRight aria-hidden="true" data-icon="inline-end" />
          </Button>
        </nav>
      )}
    </div>
  );
}
