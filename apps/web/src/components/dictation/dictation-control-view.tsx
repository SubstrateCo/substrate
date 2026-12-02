import type { DictationStatus } from "@substrate/contracts/desktop/dictation-ipc";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Mic, Square, X } from "lucide-react";

export function DictationControlView({
  phase,
  disabled,
  onStart,
  onStop,
  onCancel,
}: {
  phase: DictationStatus["phase"];
  disabled: boolean;
  onStart: () => void;
  onStop: () => void;
  onCancel: () => void;
}) {
  const recording = phase === "recording";
  const waiting = phase === "starting" || phase === "transcribing";
  const label = recording ? "Stop dictation" : "Dictate with Hex";
  const icon = recording ? <Square /> : <Mic />;
  const statusLabel = {
    idle: "",
    recording: "Listening…",
    starting: "Opening Hex…",
    transcribing: "Transcribing…",
  }[phase];
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={disabled || waiting}
            onPointerDown={(event) => event.preventDefault()}
            onClick={recording ? onStop : onStart}
          >
            {waiting ? <Spinner /> : icon}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {phase !== "idle" && (
        <>
          <span role="status" className="text-xs text-muted-foreground">
            {statusLabel}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Cancel dictation"
                onClick={onCancel}
              >
                <X />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Cancel dictation</TooltipContent>
          </Tooltip>
        </>
      )}
    </>
  );
}
