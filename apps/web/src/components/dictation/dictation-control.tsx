import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";

import { useEffect, useRef, useState } from "react";

import { DictationControlView } from "@/components/dictation/dictation-control-view";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { dictationBridge } from "@/lib/desktop/bridges";
import { useDictationStatus } from "@/queries/desktop/dictation";
import { toast } from "sonner";

export type DictationTarget = {
  disabled: boolean;
  onCapture: () => (text: string) => boolean;
};

export function DictationControl(props: DictationTarget) {
  const bridge = dictationBridge();
  return bridge ? <ConnectedDictationControl {...props} bridge={bridge} /> : null;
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
    try {
      const text = await bridge.finish({ id: current.id });
      if (operation.current !== current) return;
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
      if (operation.current === current)
        toast.error(
          actionErrorMessage(
            error instanceof Error ? error : new Error(),
            "Could not finish dictation. Please try again.",
          ),
        );
    } finally {
      if (operation.current === current) {
        operation.current = null;
        setLocalPhase("idle");
      }
    }
  }
  function cancel() {
    const current = operation.current;
    operation.current = null;
    setLocalPhase("idle");
    if (current) void bridge.cancel({ id: current.id }).catch(() => {});
  }
  return (
    <DictationControlView
      phase={localPhase}
      disabled={disabled || (localPhase === "idle" && status.data.phase !== "idle")}
      onStart={() => void start()}
      onStop={() => void stop()}
      onCancel={cancel}
    />
  );
}
