import { useContext, useEffect, useRef, type ReactNode } from "react";

import {
  PageSheetContext,
  PageSheetSuspendedContext,
} from "@/components/layout/sheet/page-sheet-context";
import { useWorkspaceSheets } from "@/components/layout/sheet/workspace-sheets-context";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export function ContactDetailPane({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const suspended = useContext(PageSheetSuspendedContext);
  const workspace = useWorkspaceSheets();
  const pane = useRef<HTMLDivElement>(null);
  const sheets = workspace?.sheets;
  useEffect(() => {
    if (!suspended) return sheets?.registerAside(label);
  }, [sheets, suspended, label]);
  useEffect(() => {
    if (suspended) return;
    pane.current?.focus({ preventScroll: true });
  }, [suspended]);
  useEffect(() => {
    if (suspended) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const overlay = document.querySelector(
        '[role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"]',
      );
      const anotherDialog = [...document.querySelectorAll('[role="dialog"]')].some(
        (dialog) => dialog !== pane.current,
      );
      if (overlay || anotherDialog) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [suspended, onClose]);
  if (suspended) return null;
  return (
    <PageSheetContext.Provider value={{ label, onClose }}>
      <div
        ref={pane}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
      >
        {workspace?.back && (
          <div className="shrink-0 border-b px-4 py-2">
            <Button variant="link" size="sm" onClick={workspace.back}>
              <ArrowLeft aria-hidden="true" data-icon="inline-start" />
              Back to previous panel
            </Button>
          </div>
        )}
        {children}
      </div>
    </PageSheetContext.Provider>
  );
}
