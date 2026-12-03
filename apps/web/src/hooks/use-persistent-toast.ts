import { useEffect, useEffectEvent, type ReactElement } from "react";

import { toast } from "sonner";

/**
 * Shows `content` in a toast that stays until it is closed, and hides it when `content` is null.
 * Sonner reports dismissals from code too. Only the person's own close, by button or swipe, calls
 * `onUserDismiss`; a dismissal after the content was replaced, hidden, or unmounted is ignored.
 */
export function usePersistentToast(
  id: string,
  content: ReactElement | null,
  onUserDismiss: () => void,
) {
  const dismissedByUser = useEffectEvent(onUserDismiss);
  useEffect(() => {
    if (!content) {
      toast.dismiss(id);
      return;
    }
    let replaced = false;
    toast.custom(() => content, {
      id,
      duration: Number.POSITIVE_INFINITY,
      onDismiss: () => {
        if (!replaced) dismissedByUser();
      },
    });
    return () => {
      replaced = true;
    };
  }, [id, content]);
  useEffect(() => () => void toast.dismiss(id), [id]);
}
