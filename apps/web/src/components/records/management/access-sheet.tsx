import { useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

/**
 * The side sheet that every Share and View access action opens. It covers the whole app at the
 * same layer as dialogs. The body owns its own layout and scrolling.
 */
export function AccessSheet({
  title,
  description,
  pending = false,
  onClose,
  onRestoreFocus,
  children,
}: {
  title: string;
  description: ReactNode;
  pending?: boolean;
  onClose: () => void;
  onRestoreFocus?: () => void;
  children: ReactNode;
}) {
  const descriptionId = useId();
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus });
  return (
    <>
      {createPortal(
        <div ref={setLayer} className="pointer-events-none fixed inset-0 z-50" />,
        document.body,
      )}
      {/* Wait for the layer, so the sheet never mounts in the body first and moves. */}
      {layer && (
        <Sheet {...modal.root}>
          <SheetContent
            container={layer}
            side="right"
            aria-describedby={descriptionId}
            className="w-full sm:w-2xl"
            {...modal.content}
          >
            <div className="grid shrink-0 gap-1.5 border-b px-5 pt-5 pr-14 pb-4 max-sm:px-4">
              <SheetTitle>{title}</SheetTitle>
              <p id={descriptionId} className="text-sm text-muted-foreground">
                {description}
              </p>
            </div>
            {children}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

/** A padded, scrolling body for sheets whose content has no fixed controls. */
export function AccessSheetBody({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-0 min-w-0 flex-1 content-start gap-6 overflow-y-auto overscroll-contain px-5 py-5 max-sm:px-4">
      {children}
    </div>
  );
}
