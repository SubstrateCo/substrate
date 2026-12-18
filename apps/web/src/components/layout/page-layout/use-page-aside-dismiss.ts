import { useEffect } from "react";

import { useWorkspaceSheets } from "@/components/layout/sheet/workspace-sheets-context";

export function usePageAsideDismiss(onClose: () => void, enabled = true, label?: string) {
  const sheets = useWorkspaceSheets()?.sheets;
  useEffect(() => {
    if (enabled && label) return sheets?.registerAside(label);
  }, [sheets, enabled, label]);
  useEffect(() => {
    if (!enabled) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // Portalled surfaces own Escape even when focus is still in the underlying pane.
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"]',
        )
      )
        return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [onClose, enabled]);
}
