import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Video } from "lucide-react";

/** Shows beside a person's name while they are in a call. */
export function CallMark() {
  return (
    <ActionTooltip label="In a call">
      <span role="img" aria-label="In a call" tabIndex={0} className="shrink-0 text-success">
        <Video aria-hidden="true" className="size-3.5" />
      </span>
    </ActionTooltip>
  );
}
