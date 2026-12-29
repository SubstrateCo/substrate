import { useContext, useEffect, useRef, type ReactNode } from "react";

import { usePageAsideDismiss } from "@/components/layout/page-layout/use-page-aside-dismiss";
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
  usePageAsideDismiss(onClose, !suspended, label, pane);
  useEffect(() => {
    if (suspended) return;
    pane.current?.focus({ preventScroll: true });
  }, [suspended]);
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
