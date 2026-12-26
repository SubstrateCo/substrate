import { Fragment } from "react";

import { paginationPages } from "./pagination-pages";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
} from "@/components/ui/pagination";
import { ChevronLeft, ChevronRight } from "lucide-react";

export type PagerProps = {
  name: string;
  summary?: string;
  pageIndex: number;
  /** -1 when the total is unknown (cursor APIs): the pager shows "Page N". */
  pageCount: number;
  canPrevious: boolean;
  canNext: boolean;
  onPageChange: (pageIndex: number) => void;
  disabled?: boolean;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
};

/** The one pager for tables, boards, and lists. Hide it while there is one page. */
export function Pager({
  name,
  summary,
  pageIndex,
  pageCount,
  canPrevious,
  canNext,
  onPageChange,
  disabled = false,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
}: PagerProps) {
  const known = pageCount >= 0;
  const pages = known ? paginationPages(pageIndex, pageCount) : [];
  return (
    <div className="@container flex min-w-0 flex-wrap items-center justify-end gap-3">
      {summary && (
        <span className="mr-auto text-xs text-muted-foreground tabular-nums">{summary}</span>
      )}
      {pageSize !== undefined && pageSizeOptions && onPageSizeChange && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>Rows per page</span>
          <OptionSelect
            value={String(pageSize)}
            onChange={(value) => onPageSizeChange(+value)}
            disabled={disabled}
            options={pageSizeOptions.map((option) => ({ value: String(option), label: option }))}
            trigger={{ "aria-label": "Rows per page", size: "sm" }}
          />
        </div>
      )}
      <div className="w-auto">
        <Pagination aria-label={`${name} pagination`}>
          <PaginationContent>
            <PaginationItem>
              <IconAction
                type="button"
                size="icon"
                label="Previous page"
                disabled={disabled || !canPrevious}
                onClick={() => onPageChange(pageIndex - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </IconAction>
            </PaginationItem>
            <PaginationItem visibility={known ? "compact" : "always"}>
              <span className="px-2 text-xs text-muted-foreground tabular-nums">
                Page {pageIndex + 1}
                {known && ` of ${pageCount}`}
              </span>
            </PaginationItem>
            {pages.map((page, index) => {
              const previous = pages[index - 1];
              return (
                <Fragment key={page}>
                  {previous !== undefined && page - previous > 1 && (
                    <PaginationItem visibility="expanded">
                      <PaginationEllipsis />
                    </PaginationItem>
                  )}
                  <PaginationItem visibility="expanded">
                    <Button
                      type="button"
                      variant={page === pageIndex ? "outline" : "ghost"}
                      size="icon"
                      aria-label={`Go to page ${page + 1}`}
                      aria-current={page === pageIndex ? "page" : undefined}
                      disabled={disabled}
                      onClick={() => onPageChange(page)}
                    >
                      {page + 1}
                    </Button>
                  </PaginationItem>
                </Fragment>
              );
            })}
            <PaginationItem>
              <IconAction
                type="button"
                size="icon"
                label="Next page"
                disabled={disabled || !canNext}
                onClick={() => onPageChange(pageIndex + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </IconAction>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  );
}
