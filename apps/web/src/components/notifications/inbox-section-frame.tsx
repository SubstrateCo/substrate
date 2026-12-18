import type { ReactNode } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { cn } from "cn";

export function InboxSectionFrame({
  loading = false,
  loadingLabel,
  failed = false,
  errorTitle,
  errorDescription,
  stale,
  empty,
  emptyState,
  onRetry,
  width = "full",
  header,
  footer,
  children,
}: {
  loading?: boolean;
  loadingLabel: string;
  failed?: boolean;
  errorTitle: string;
  errorDescription?: string;
  stale?: string;
  empty: boolean;
  emptyState: ReactNode;
  onRetry?: () => void;
  width?: "full" | "reading";
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  if (loading) return <LoadingState label={loadingLabel} variant="compact" />;
  if (failed)
    return <ErrorState title={errorTitle} description={errorDescription} onRetry={onRetry} />;
  return (
    <div
      className={cn(
        "w-full min-w-0",
        width === "reading" ? "mx-auto max-w-3xl gap-6" : "gap-4",
        empty ? "flex flex-1 flex-col" : "grid content-start",
      )}
    >
      {stale && <StaleNotice title={stale} onRetry={onRetry} />}
      {header}
      {empty ? emptyState : children}
      {footer}
    </div>
  );
}
