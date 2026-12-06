import { useRef } from "react";

/**
 * Runs a menu choice after the menu has closed and returned focus, so a dialog it opens keeps
 * focus and gives it back to the menu button when it closes.
 */
export function useAfterClose() {
  const pending = useRef<(() => void) | null>(null);
  return {
    later: (action: () => void) => {
      pending.current = action;
    },
    onCloseAutoFocus: (event: Event) => {
      const action = pending.current;
      pending.current = null;
      if (!action) return;
      event.preventDefault();
      action();
    },
  };
}
