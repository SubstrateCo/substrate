import type { ReactNode } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";

/**
 * A control that is unavailable for a reason, with the reason in a tooltip. A disabled button
 * cannot take focus, so the wrapper does, and keyboard users reach the reason too.
 */
export function WithReason({
  reason,
  children,
}: {
  reason: string | undefined;
  children: ReactNode;
}) {
  if (!reason) return children;
  return (
    <ActionTooltip label={reason}>
      <span role="group" aria-label={reason} tabIndex={0} className="inline-flex">
        {children}
      </span>
    </ActionTooltip>
  );
}
