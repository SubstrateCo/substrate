import {
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { launcherOf } from "@/components/feedback/dialogs/use-focus-return";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageSheetContext,
  PageSheetSuspendedContext,
  usePageSheet,
} from "@/components/layout/sheet/page-sheet-context";
import type { SheetState } from "@/components/layout/sheet/sheet-coordinator";
import { useWorkspaceSheets } from "@/components/layout/sheet/workspace-sheets-context";
import { Button } from "@/components/ui/button";
import { ControlTarget } from "@/components/ui/control-target";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "cn";
import { ArrowLeft, X } from "lucide-react";

const emptyState: SheetState = {};
const fallbackSnapshot = () => emptyState;
const fallbackSubscribe = () => () => {};

const selectedTabInsteadOfUnselected = (element: HTMLElement) =>
  element.matches('[role="tab"][aria-selected="false"]')
    ? element
        .closest('[role="tablist"]')
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    : element;

export function PageSheet({
  open: requestedOpen,
  onOpenChange,
  label,
  children,
  className,
  transient = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  children: ReactNode;
  className?: string;
  transient?: boolean;
}) {
  const id = useId();
  const workspace = useWorkspaceSheets();
  const sheets = workspace?.sheets;
  const state = useSyncExternalStore(
    sheets?.subscribe ?? fallbackSubscribe,
    sheets?.snapshot ?? fallbackSnapshot,
  );
  const suspended = useContext(PageSheetSuspendedContext) && !transient;
  const change = useRef(onOpenChange);
  useLayoutEffect(() => {
    change.current = onOpenChange;
  });
  useLayoutEffect(() => {
    if (!sheets || !requestedOpen || suspended) return;
    void sheets.open(id, { label, transient, dismiss: () => change.current(false) });
    return () => sheets.remove(id);
  }, [sheets, id, requestedOpen, suspended, label, transient]);
  const active = !sheets || state.active === id;
  const open = requestedOpen && !suspended && active;
  const wide = useMediaQuery("(min-width: 1024px)");
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [previous, setPrevious] = useState(children);
  if (open && previous !== children) setPrevious(children);
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (requestedOpen) opener.current = launcherOf(document.activeElement);
  }, [requestedOpen]);
  const outside = useRef(false);
  const returnLabel = state.returnLabel;
  let back = workspace?.back;
  if (transient) back = returnLabel ? () => onOpenChange(false) : undefined;
  const layer = workspace?.container ?? container;
  return (
    <PageSheetContext.Provider value={{ onClose: () => onOpenChange(false), label }}>
      {!workspace && (
        <div ref={setContainer} className="pointer-events-none absolute inset-0 z-20" />
      )}
      {layer && !suspended && (active || (!requestedOpen && !state.active)) && (
        <Sheet open={open} onOpenChange={onOpenChange} modal={!wide}>
          <SheetContent
            container={layer}
            showCloseButton={false}
            aria-describedby={undefined}
            aria-modal={!wide || undefined}
            className={cn(
              "@container w-full overflow-clip max-sm:overflow-clip lg:w-xl lg:max-w-full",
              className,
            )}
            onOpenAutoFocus={(event) => {
              outside.current = false;
              event.preventDefault();
              layer
                .querySelector<HTMLElement>('[data-slot="sheet-content"]')
                ?.focus({ preventScroll: true });
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (outside.current) return;
              const current = sheets?.snapshot().active;
              if (current && current !== id) return;
              if (opener.current instanceof HTMLElement && opener.current.isConnected) {
                selectedTabInsteadOfUnselected(opener.current)?.focus({ preventScroll: true });
              }
            }}
            onInteractOutside={(event) => {
              if (wide || event.detail.originalEvent.type === "focusin") {
                event.preventDefault();
                return;
              }
              const original = event.detail.originalEvent;
              if ("button" in original && original.button !== 0) {
                event.preventDefault();
                return;
              }
              outside.current = true;
            }}
          >
            <div className="sr-only">
              <SheetTitle>{label}</SheetTitle>
            </div>
            {back && (
              <div className="shrink-0 border-b px-4 py-2">
                <Button variant="link" size="sm" onClick={back}>
                  <ArrowLeft aria-hidden="true" data-icon="inline-start" />
                  {returnLabel ? `Back to ${returnLabel.toLowerCase()}` : "Back to previous panel"}
                </Button>
              </div>
            )}
            {open ? children : previous}
          </SheetContent>
        </Sheet>
      )}
    </PageSheetContext.Provider>
  );
}

export function PageSheetHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  const sheet = usePageSheet();
  return (
    <PageHeader
      variant="pane"
      title={title}
      actions={
        <ControlTarget asChild mode="small-icons">
          <div
            role="group"
            aria-label={`${sheet?.label ?? "Record"} actions`}
            className="flex items-center gap-0.5"
          >
            {actions}
            <IconAction
              label={`Close ${sheet?.label.toLowerCase() ?? "record"}`}
              onClick={sheet?.onClose}
            >
              <X aria-hidden />
            </IconAction>
          </div>
        </ControlTarget>
      }
    />
  );
}

export function PageSheetBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5",
        className,
      )}
      {...props}
    />
  );
}
