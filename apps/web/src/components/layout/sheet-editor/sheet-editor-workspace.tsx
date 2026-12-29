import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { PanelLeft, PanelRight, X } from "lucide-react";

export function SheetEditorWorkspace({
  label,
  title,
  actions,
  children,
  onClose,
  onUndo,
  onRedo,
  onClearSelection,
}: {
  label: string;
  title: ReactNode;
  actions: ReactNode;
  children: ReactNode;
  onClose: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onClearSelection?: () => void;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const frame = document.querySelector<HTMLElement>("[data-desktop-frame]");
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {createPortal(
        <div
          ref={setContainer}
          className={
            frame
              ? "fixed inset-x-0 top-(--desktop-title-bar-height) bottom-0 z-50"
              : "fixed inset-0 z-50"
          }
        />,
        frame ?? document.body,
      )}
      {container && (
        <SheetContent
          container={container}
          showCloseButton={false}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.target instanceof HTMLElement) event.target.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (!event.defaultPrevented && onClearSelection) {
              event.preventDefault();
              onClearSelection();
            }
          }}
          onKeyDown={(event) => {
            if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey) return;
            if (
              event.target instanceof HTMLElement &&
              event.target.closest("input,textarea,[contenteditable=true],[role=combobox]")
            )
              return;
            const key = event.key.toLowerCase();
            if (key !== "z" && key !== "y") return;
            const action = event.shiftKey || key === "y" ? onRedo : onUndo;
            if (!action) return;
            event.preventDefault();
            event.stopPropagation();
            action();
          }}
        >
          <div className="sr-only">
            <SheetTitle>{label}</SheetTitle>
          </div>
          <div className="flex h-full w-screen max-w-full flex-col overflow-hidden">
            <PageHeader
              variant="pane"
              title={title}
              actions={
                <div className="flex items-center gap-1.5">
                  {actions}
                  <IconAction
                    type="button"
                    label={`Close ${label.toLowerCase()}`}
                    onClick={onClose}
                  >
                    <X aria-hidden="true" />
                  </IconAction>
                </div>
              }
            />
            {children}
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}

export function SheetEditorStage({
  library,
  inspector,
  toolbar,
  children,
  narrow,
  panel,
  onPanelChange,
}: {
  library?: ReactNode;
  inspector?: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
  narrow: boolean;
  panel?: "library" | "inspector";
  onPanelChange: (panel?: "library" | "inspector") => void;
}) {
  return (
    <div className="relative flex min-h-0 flex-1">
      {library && (
        <aside
          aria-label="Block library"
          data-open={panel === "library"}
          className="flex w-60 shrink-0 flex-col overflow-y-auto border-r bg-surface max-xl:absolute max-xl:inset-y-0 max-xl:left-0 max-xl:z-30 max-xl:shadow-floating max-xl:data-[open=false]:hidden"
        >
          <div className="flex justify-end p-2 xl:hidden">
            <IconAction label="Close library" onClick={() => onPanelChange()}>
              <X />
            </IconAction>
          </div>
          {library}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col bg-inset">
        <div className="flex min-h-12 shrink-0 items-center justify-center gap-2 px-3">
          {library && (
            <div className="xl:hidden">
              <IconAction label="Open block library" onClick={() => onPanelChange("library")}>
                <PanelLeft />
              </IconAction>
            </div>
          )}
          {toolbar}
          {inspector && (
            <div className="lg:hidden">
              <IconAction label="Open properties" onClick={() => onPanelChange("inspector")}>
                <PanelRight />
              </IconAction>
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-3 pt-1 pb-8 sm:px-6">
          <div
            data-narrow={narrow}
            className="mx-auto grid w-full max-w-2xl gap-6 rounded-xl bg-surface p-4 shadow-sm ring-1 ring-border data-[narrow=true]:max-w-xl"
          >
            {children}
          </div>
        </div>
      </div>
      {inspector && (
        <aside
          aria-label="Properties"
          data-open={panel === "inspector"}
          className="w-64 shrink-0 overflow-y-auto border-l bg-surface max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:shadow-floating max-lg:data-[open=false]:hidden"
        >
          <div className="flex h-12 items-center justify-between border-b px-4 font-medium">
            Properties
            <div className="lg:hidden">
              <IconAction label="Close properties" onClick={() => onPanelChange()}>
                <X />
              </IconAction>
            </div>
          </div>
          {inspector}
        </aside>
      )}
    </div>
  );
}
