import type { ReactNode } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import type { ResourceState } from "@/lib/resource-state";

export function ResourceBoundary<T>({
  state,
  name,
  loading,
  onRetry,
  children,
}: {
  state: ResourceState<T>;
  name: string;
  loading?: ReactNode;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  if (state.data === undefined) {
    if (state.status === "loading") return loading ?? <LoadingState label={`Loading ${name}`} />;
    const unavailable = state.status === "unavailable";
    return (
      <ErrorState
        title={
          unavailable
            ? `${name.charAt(0).toUpperCase()}${name.slice(1)} unavailable`
            : `Could not load ${name}`
        }
        description={
          unavailable ? "This content was removed or you no longer have access." : undefined
        }
        onRetry={unavailable ? undefined : onRetry}
      />
    );
  }
  return (
    <>
      {state.status === "stale" && (
        <StaleNotice title={`Could not refresh ${name}`} onRetry={onRetry} />
      )}
      {children(state.data)}
    </>
  );
}
