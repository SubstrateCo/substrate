import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dictationBridge } from "@/lib/desktop/bridges";
import { useDictationStatus } from "@/queries/desktop/dictation";
import { Mic, Square, X } from "lucide-react";
import { toast } from "sonner";

export type DictationTarget = {
  disabled: boolean;
  onCapture: () => (text: string) => boolean;
};

export function DictationControl(props: DictationTarget) {
  const bridge = dictationBridge();
  return bridge ? <ConnectedDictationControl {...props} bridge={bridge} /> : null;
}

/**
 * Finishes a recording and inserts its text, or reports why it could not. It is outside the
 * control because a `try/finally` stops the React Compiler from memoising the control, which
 * renders with its composer on every keystroke. It never throws.
 */
async function finishDictation(
  bridge: DictationAPI,
  current: { id: string; insert: (text: string) => boolean },
  isCurrent: () => boolean,
) {
  try {
    const text = await bridge.finish({ id: current.id });
    if (!isCurrent()) return;
    if (!text.trim()) toast.info("Hex didn’t hear any speech.");
    else if (!current.insert(text))
      toast("Your draft changed. Copy the dictation to insert it yourself.", {
        duration: Infinity,
        action: {
          label: "Copy text",
          onClick: () =>
            void navigator.clipboard
              .writeText(text)
              .catch(() => toast.error("Could not copy dictation.")),
        },
      });
  } catch (error) {
    if (isCurrent())
      toast.error(
        actionErrorMessage(
          error instanceof Error ? error : new Error(),
          "Could not finish dictation. Please try again.",
        ),
      );
  }
}

function ConnectedDictationControl({
  bridge,
  disabled,
  onCapture,
}: DictationTarget & { bridge: DictationAPI }) {
  const status = useDictationStatus(bridge);
  const operation = useRef<{ id: string; insert: (text: string) => boolean } | null>(null);
  const [localPhase, setLocalPhase] = useState<"idle" | "starting" | "recording" | "transcribing">(
    "idle",
  );
  useEffect(
    () => () => {
      const current = operation.current;
      operation.current = null;
      if (current) void bridge.cancel({ id: current.id }).catch(() => {});
    },
    [bridge],
  );
  useEffect(() => {
    if (!operation.current || !status.data) return;
    const ended = status.data.phase === "idle" && (status.data.error || localPhase === "recording");
    if (!status.data.enabled || ended) {
      operation.current = null;
      // oxlint-disable-next-line react/set-state-in-effect -- Main can end a recording after a lost lease or a preference change.
      setLocalPhase("idle");
      if (status.data.error) toast.error(status.data.error);
    }
  }, [status.data, localPhase]);
  if (!status.data?.enabled) return null;
  async function start() {
    if (operation.current) return;
    const current = { id: crypto.randomUUID(), insert: onCapture() };
    operation.current = current;
    setLocalPhase("starting");
    try {
      await bridge.start({ id: current.id });
      if (operation.current === current) setLocalPhase("recording");
    } catch (error) {
      if (operation.current !== current) return;
      operation.current = null;
      setLocalPhase("idle");
      toast.error(
        actionErrorMessage(
          error instanceof Error ? error : new Error(),
          "Could not start dictation. Check that Hex is ready.",
        ),
      );
    }
  }
  async function stop() {
    const current = operation.current;
    if (!current || localPhase !== "recording") return;
    setLocalPhase("transcribing");
    await finishDictation(bridge, current, () => operation.current === current);
    if (operation.current === current) {
      operation.current = null;
      setLocalPhase("idle");
    }
  }
  function cancel() {
    const current = operation.current;
    operation.current = null;
    setLocalPhase("idle");
    if (current) void bridge.cancel({ id: current.id }).catch(() => {});
  }
  const blocked = disabled || (localPhase === "idle" && status.data.phase !== "idle");
  const recording = localPhase === "recording";
  const waiting = localPhase === "starting" || localPhase === "transcribing";
  const label = recording ? "Stop dictation" : "Dictate with Hex";
  const icon = recording ? <Square /> : <Mic />;
  const statusLabel = {
    idle: "",
    recording: "Listening…",
    starting: "Opening Hex…",
    transcribing: "Transcribing…",
  }[localPhase];
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={blocked || waiting}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => void (recording ? stop() : start())}
          >
            {waiting ? <Spinner /> : icon}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {localPhase !== "idle" && (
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
                onClick={cancel}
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
