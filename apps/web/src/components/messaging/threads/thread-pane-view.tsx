import type { ReactNode } from "react";

import { PaneState } from "../../feedback/states/pane-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import type { ResourceStatus } from "@/lib/resource-state";

export function ThreadPane({
  state,
  error,
  onRetry,
  replies,
  composer,
}: {
  state: ResourceStatus;
  error?: Error | null;
  onRetry: () => void;
  replies: ReactNode;
  composer: ReactNode;
}) {
  if (state === "error" || state === "unavailable")
    return (
      <PaneState
        label="Thread unavailable"
        error={error}
        onRetry={state === "unavailable" ? undefined : onRetry}
      />
    );
  return (
    <>
      {state === "stale" && (
        <StaleNotice className="px-4 py-2" title="Replies may be out of date." />
      )}
      {replies}
      <div className="mt-auto shrink-0">{composer}</div>
    </>
  );
}
