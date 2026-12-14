import { useEffect, useEffectEvent, type ReactElement } from "react";

import { toast } from "sonner";

/**
 * Shows persistent content, or hides it when null.
 * Sonner also reports code dismissals; only the current toast calls `onUserDismiss`.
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
