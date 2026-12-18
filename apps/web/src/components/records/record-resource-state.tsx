import type { ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { usePageSheet } from "@/components/layout/sheet/page-sheet-context";
import { useDelayedLoading } from "@/hooks/timing/use-delayed-loading";
import type { ResourceState } from "@/lib/resource-state";
import { cn } from "cn";
import { Unlink } from "lucide-react";

type RecordResourceViews = {
  onRetry: () => void;
  loading?: ReactNode;
  record?: boolean;
  compact?: boolean;
  noun?: string;
  recordLabel?: string;
};

export function RecordResourceBoundary<T>({
  state,
  children,
  ...views
}: RecordResourceViews & { state: ResourceState<T>; children: (data: T) => ReactNode }) {
  if (state.data === undefined)
    return (
      <RecordResourceFallback pending={state.status === "loading"} error={state.error} {...views} />
    );
  return children(state.data);
}

export function RecordResourceFallback({
  pending,
  error,
  onRetry,
  loading,
  record = false,
  compact = false,
  noun,
  recordLabel,
}: RecordResourceViews & { pending: boolean; error: Error | null }) {
  const showLoading = useDelayedLoading(pending);
  const sheet = usePageSheet();
  if (error) {
    const content = isAccessFailure(error) ? (
      <ContentNotice
        icon={Unlink}
        variant={compact ? "compact" : "pane"}
        title={
          noun
            ? `${noun.charAt(0).toUpperCase()}${noun.slice(1)} unavailable`
            : "Record unavailable"
        }
        description={
          noun
            ? "You may not have access to these records in this workspace."
            : "This record may be unavailable or you may not have access in this workspace."
        }
      />
    ) : (
      <ErrorState
        variant={compact ? "compact" : undefined}
        title={`Couldn’t load ${noun ?? recordLabel ?? "records"}`}
        onRetry={onRetry}
      />
    );
    if (!record || !sheet) return content;
    return (
      <>
        <PageSheetHeader title={sheet.label} />
        <PageSheetBody>{content}</PageSheetBody>
      </>
    );
  }
  if (!pending) return null;
  return (
    <div className={cn("contents", !showLoading && "invisible")}>
      {loading ?? <LoadingState label="Loading records" variant="table" />}
    </div>
  );
}
