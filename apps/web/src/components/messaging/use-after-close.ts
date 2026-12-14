import { useRef } from "react";

/**
 * Let the selected action take focus once the menu closes.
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
