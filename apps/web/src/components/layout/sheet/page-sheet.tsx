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
import { PageHeader } from "@/components/layout/page-layout/page-header";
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
import { useMinWidth } from "@/hooks/media/use-media-query";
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

type PageSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  children: ReactNode;
  size?: "default" | "wide";
  transient?: boolean;
};

function useSheetRegistration({
  open: requestedOpen,
  onOpenChange,
  label,
  transient = false,
}: PageSheetProps) {
  const id = useId();
  const workspace = useWorkspaceSheets();
  const sheets = workspace?.sheets;
  const state = useSyncExternalStore(
    sheets?.subscribe ?? fallbackSubscribe,
    sheets?.snapshot ?? fallbackSnapshot,
  );
  const suspended = useContext(PageSheetSuspendedContext) && !transient;
  const requested = requestedOpen && !suspended;
  const change = useRef(onOpenChange);
  useLayoutEffect(() => {
    change.current = onOpenChange;
  });
  useLayoutEffect(() => {
    if (!sheets || !requested) return;
    void sheets.open(id, { label, transient, dismiss: () => change.current(false) });
    return () => sheets.remove(id);
  }, [sheets, id, requested, label, transient]);
  const active = !sheets || state.active === id;
  return {
    id,
    workspace,
    returnLabel: state.returnLabel,
    open: requested && active,
    mounted: !suspended && (active || (!requestedOpen && !state.active)),
  };
}

export function PageSheet(props: PageSheetProps) {
  const { open: requestedOpen, onOpenChange, label, children, size, transient } = props;
  const { id, workspace, returnLabel, open, mounted } = useSheetRegistration(props);
  const wide = useMinWidth("lg");
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [previous, setPrevious] = useState(children);
  if (open && previous !== children) setPrevious(children);
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (requestedOpen) opener.current = launcherOf(document.activeElement);
  }, [requestedOpen]);
  const outside = useRef(false);
  const close = () => onOpenChange(false);
  let back = workspace?.back;
  if (transient) back = returnLabel ? close : undefined;
  const layer = workspace?.container ?? container;
  return (
    <PageSheetContext.Provider value={{ onClose: close, label }}>
      {!workspace && (
        <div ref={setContainer} className="pointer-events-none absolute inset-0 z-20" />
      )}
      {layer && mounted && (
        <Sheet open={open} onOpenChange={onOpenChange} modal={!wide}>
          <SheetContent
            container={layer}
            showCloseButton={false}
            aria-describedby={undefined}
            aria-modal={!wide || undefined}
            layout={size === "wide" ? "page-wide" : "page"}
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
              const current = workspace?.sheets.snapshot().active;
              if (current && current !== id) return;
              if (opener.current instanceof HTMLElement && opener.current.isConnected) {
                selectedTabInsteadOfUnselected(opener.current)?.focus({ preventScroll: true });
              }
            }}
            onInteractOutside={(event) => {
              const original = event.detail.originalEvent;
              const notification =
                original.target instanceof Element &&
                original.target.closest("[data-sonner-toast]");
              if (
                notification ||
                original.type === "focusin" ||
                ("button" in original && original.button !== 0)
              ) {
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
              <div className="flex shrink-0 items-center border-b px-4 max-lg:py-2 lg:box-content lg:h-12 lg:border-b-(--page-border)">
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

export function PageSheetBody(props: Omit<ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-5"
      style={undefined}
    />
  );
}
