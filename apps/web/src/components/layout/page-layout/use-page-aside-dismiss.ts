import { useEffect, useEffectEvent, type RefObject } from "react";

import { useWorkspaceSheets } from "@/components/layout/sheet/workspace-sheets-context";

export function usePageAsideDismiss(
  onClose: () => void,
  enabled: boolean,
  label: string,
  ownDialog?: RefObject<HTMLElement | null>,
) {
  const sheets = useWorkspaceSheets()?.sheets;
  useEffect(() => {
    if (enabled) return sheets?.registerAside(label);
  }, [sheets, enabled, label]);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!enabled) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // Portalled surfaces own Escape even when focus is still in the underlying pane.
      if (
        [
          ...document.querySelectorAll(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"]',
          ),
        ].some(
          (overlay) =>
            overlay !== ownDialog?.current &&
            !overlay.closest('[data-state="closed"], [hidden], [aria-hidden="true"]'),
        )
      )
        return;
      event.preventDefault();
      close();
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [enabled, ownDialog]);
}
