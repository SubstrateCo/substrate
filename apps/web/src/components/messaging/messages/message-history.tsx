import type { ReactNode } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { MessageSkeletons } from "@/components/messaging/messages/message-loading";
import { Button } from "@/components/ui/button";
import { ArrowDown } from "lucide-react";

/** An edge of the shown history: more to load, loading, failed, or the end. */
export type HistoryEdge = {
  status: "more" | "loading" | "error" | "end";
  onLoad: () => void;
};

/**
 * The content past an edge of the shown history. Placeholder rows stand in for messages that
 * load as the reader nears them; at the end, `end` shows instead.
 */
export function HistoryEdgeContent({
  edge,
  label,
  end,
}: {
  edge: HistoryEdge;
  label: string;
  end?: ReactNode;
}) {
  if (edge.status === "end") return end;
  if (edge.status === "error")
    return (
      <div className="px-4 py-2">
        <ErrorState variant="compact" title={`Couldn’t load ${label}`} onRetry={edge.onLoad} />
      </div>
    );
  const rows = (
    <div aria-hidden="true" data-history-placeholder="">
      <MessageSkeletons count={3} />
    </div>
  );
  if (edge.status === "more") return rows;
  return (
    <div role="status" aria-label={`Loading ${label}`}>
      {rows}
    </div>
  );
}

export function JumpToLatest({
  label = "Back to latest",
  hasPrevious,
  onLatest,
}: {
  label?: string;
  hasPrevious: boolean;
  onLatest: () => void;
}) {
  if (!hasPrevious) return null;
  return (
    <span className="pointer-events-auto rounded-md shadow-floating">
      <Button type="button" size="sm" variant="outline" onClick={onLatest}>
        <ArrowDown aria-hidden="true" />
        {label}
      </Button>
    </span>
  );
}
