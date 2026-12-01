import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { PendingButton } from "@/components/feedback/pending-button";
import { toneText } from "@/components/feedback/tag-styles";
import { Pressable } from "@/components/ui/pressable";
import type { WorkTone } from "@/lib/agent-work/status";
import { cn } from "cn";
import { Check, ChevronRight, CircleAlert, Square, X } from "lucide-react";

function ToneIcon({ tone }: { tone: WorkTone }) {
  if (tone === "done")
    return <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" />;
  if (tone === "failed")
    return <X aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />;
  if (tone === "attention")
    return <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />;
  return null;
}

export function WorkStatus({
  tone,
  label,
  activity,
  onTranscript,
  onStop,
  stopping,
}: {
  tone: WorkTone;
  label: string;
  activity: string | null;
  onTranscript: () => void;
  onStop?: () => void;
  stopping: boolean;
}) {
  return (
    <span className="flex max-w-full min-w-0 flex-1 items-center gap-1">
      <ActionTooltip label="Open transcript">
        <Pressable
          onClick={onTranscript}
          className="group/status flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ToneIcon tone={tone} />
          <span className={cn("min-w-0 wrap-anywhere tabular-nums", toneText[tone])}>{label}</span>
          {tone === "working" && activity && (
            <span className="max-w-80 min-w-0 truncate">· {activity}</span>
          )}
          <ChevronRight
            aria-hidden="true"
            className="size-3 shrink-0 opacity-0 transition-opacity group-hover/status:opacity-100 group-focus-visible/status:opacity-100"
          />
          <span className="sr-only">Open transcript</span>
        </Pressable>
      </ActionTooltip>
      {(onStop || stopping) && (
        <ActionTooltip label="Stop run">
          <PendingButton
            type="button"
            size="icon-xs"
            variant="destructive-ghost"
            // oxlint-disable-next-line shadcn/no-restyle -- Stop an active run stays red at rest; it is not a muted delete-row action. It sits at the end of the byline.
            className="ml-auto data-[size^=icon]:text-destructive"
            aria-label="Stop run"
            pending={stopping}
            onClick={onStop}
          >
            <Square aria-hidden="true" />
          </PendingButton>
        </ActionTooltip>
      )}
    </span>
  );
}

export function MutedWorkLine({ label }: { label: string }) {
  return <p className="mt-1 text-xs text-muted-foreground">{label}</p>;
}
