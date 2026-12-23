import type { ComponentProps, ReactNode } from "react";

import { DirectoryPagination } from "@/components/directory/pagination";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
// oxlint-disable-next-line no-restricted-imports -- Admin uses an approved lightweight table instead of the web-only AppTable stack.
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";

export function DirectoryTable({
  name,
  columns,
  columnCount,
  children,
  empty,
  loading,
  fetching,
  error,
  onRetry,
  pagination,
}: {
  name: string;
  columns: ReactNode;
  columnCount: number;
  children: ReactNode;
  empty: boolean;
  loading: boolean;
  fetching: boolean;
  error: Error | null;
  onRetry: () => void;
  pagination?: Omit<ComponentProps<typeof DirectoryPagination>, "name" | "disabled">;
}) {
  let state: ReactNode = null;
  if (loading)
    state = (
      <div
        role="status"
        className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground"
      >
        <Spinner aria-hidden="true" />
        Loading {name}
      </div>
    );
  else if (error)
    state = (
      <ContentNotice
        title={`Couldn't load ${name}`}
        description={actionErrorMessage(error, "Try again.")}
        tone="error"
        action={
          <Button variant="outline" onClick={onRetry}>
            Try again
          </Button>
        }
      />
    );
  else if (empty)
    state = (
      <ContentNotice
        title={`No ${name} found`}
        description="Try another search, or clear it to show all results."
      />
    );
  return (
    <div className="@container overflow-hidden rounded-xl border" aria-busy={fetching}>
      <div key={pagination?.offset} className="max-h-128 overflow-auto">
        <Table aria-label={name}>
          <TableHeader>
            <TableRow>{columns}</TableRow>
          </TableHeader>
          <TableBody>
            {state ? (
              <TableRow>
                <TableCell colSpan={columnCount}>
                  <div className="whitespace-normal">{state}</div>
                </TableCell>
              </TableRow>
            ) : (
              children
            )}
          </TableBody>
        </Table>
      </div>
      {pagination && <DirectoryPagination {...pagination} name={name} disabled={fetching} />}
    </div>
  );
}
