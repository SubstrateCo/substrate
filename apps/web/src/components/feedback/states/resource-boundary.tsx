import type { ComponentProps, ReactNode } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import type { ResourceState } from "@/lib/resource-state";

export function ResourceBoundary<T>({
  state,
  name,
  variant,
  loading,
  unavailableDescription = "This content was removed or you no longer have access.",
  onRetry,
  children,
}: {
  state: ResourceState<T>;
  name: string;
  variant?: ComponentProps<typeof ErrorState>["variant"];
  loading?: ReactNode;
  unavailableDescription?: string;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  if (state.data === undefined) {
    if (state.status === "loading") return loading ?? <LoadingState label={`Loading ${name}`} />;
    const unavailable = state.status === "unavailable";
    return (
      <ErrorState
        variant={variant}
        title={
          unavailable
            ? `${name.charAt(0).toUpperCase()}${name.slice(1)} unavailable`
            : `Could not load ${name}`
        }
        description={unavailable ? unavailableDescription : undefined}
        onRetry={unavailable ? undefined : onRetry}
      />
    );
  }
  return children(state.data);
}
