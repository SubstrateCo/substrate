import type { ReconnectResult } from "@substrate/contracts/calendar/view/reconnect";

import { createElement, useEffect, useEffectEvent } from "react";

import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";

/**
 * Where a Google connect or reconnect stands. Lost access after a return shows on the account
 * itself instead. The return cannot tell a first connect from a reconnect, so the copy fits both.
 */
export type ReconnectStatusState = "browser" | Exclude<ReconnectResult, "still_lost">;

const toastId = "calendar-reconnect";

/**
 * Reports a connect that no account notice covers as one toast, so the page does not shift.
 * The toast keeps its id, so "checking" turns into the result in place.
 */
export function useReconnectToast(
  state: ReconnectStatusState | null,
  provider: string,
  handlers: { onRetry: () => void; onCancel: () => void; onDone: () => void },
) {
  const retry = useEffectEvent(handlers.onRetry);
  const cancel = useEffectEvent(handlers.onCancel);
  const done = useEffectEvent(handlers.onDone);
  useEffect(() => {
    switch (state) {
      case null:
        toast.dismiss(toastId);
        return;
      case "browser":
        toast("Continue in your browser", {
          id: toastId,
          description: `Choose your ${provider} account and allow access to your calendars, then return here.`,
          duration: Number.POSITIVE_INFINITY,
          action: { label: "Open again", onClick: () => retry() },
          cancel: { label: "Cancel", onClick: () => cancel() },
        });
        return;
      case "failed":
        toast.error(`${provider} didn’t finish connecting`, {
          id: toastId,
          description: "Nothing changed. Try again and allow access to your calendars.",
          duration: Number.POSITIVE_INFINITY,
          action: { label: "Try again", onClick: () => retry() },
          onDismiss: () => done(),
        });
        return;
      case "checking":
        // Our Spinner, not toast.loading: Sonner's loader wrapper overlaps the text when unstyled.
        toast(`${provider} account connected`, {
          id: toastId,
          icon: createElement(Spinner),
          description: "Checking access to your calendars…",
          duration: Number.POSITIVE_INFINITY,
        });
        return;
      case "restored":
        toast.success(`${provider} account connected`, {
          id: toastId,
          description: "Calendar access is working.",
          duration: 6000,
          onDismiss: () => done(),
          onAutoClose: () => done(),
        });
    }
  }, [state, provider]);
  useEffect(() => () => void toast.dismiss(toastId), []);
}
