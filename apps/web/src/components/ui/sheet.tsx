import * as React from "react";

import { Button } from "@/components/ui/button";
import { ComboboxPortalContainer, isComboboxEscape } from "@/components/ui/combobox";
import { OverlayAccessory } from "@/components/ui/overlay-accessory";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Dialog } from "radix-ui";

function Sheet({ ...props }: React.ComponentProps<typeof Dialog.Root>) {
  return <Dialog.Root data-slot="sheet" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof Dialog.Portal>) {
  return <Dialog.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  ...props
}: Omit<React.ComponentProps<typeof Dialog.Overlay>, "className" | "style">) {
  return (
    <Dialog.Overlay
      data-slot="sheet-overlay"
      {...props}
      className={cn(
        "pointer-events-auto absolute inset-0 z-10 bg-overlay duration-200 ease-drawer motion-reduce:animate-none! data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0",
      )}
      style={undefined}
    />
  );
}

const sheetContentVariants = cva(
  "pointer-events-auto absolute z-20 flex max-h-dvh max-w-full flex-col overflow-hidden bg-surface text-sm text-foreground shadow-floating duration-200 ease-drawer outline-none data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:border-t data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:border-l motion-reduce:animate-none! max-sm:overflow-y-auto max-sm:overscroll-contain data-open:animate-in data-open:fade-in-0 data-[side=bottom]:data-open:slide-in-from-bottom-full data-[side=right]:data-open:slide-in-from-right-full data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0 data-[side=bottom]:data-closed:slide-out-to-bottom-full data-[side=right]:data-closed:slide-out-to-right-full",
  {
    variants: {
      layout: {
        default: "",
        page: "@container w-full overflow-clip max-sm:overflow-clip lg:w-xl lg:max-w-full",
        "page-wide": "@container w-full overflow-clip max-sm:overflow-clip lg:w-2xl lg:max-w-full",
        access: "w-full sm:w-2xl",
      },
    },
    defaultVariants: { layout: "default" },
  },
);

function SheetContent({
  layout,
  children,
  side = "right",
  showCloseButton = true,
  container,
  onEscapeKeyDown,
  ...props
}: Omit<React.ComponentProps<typeof Dialog.Content>, "className" | "style"> &
  VariantProps<typeof sheetContentVariants> & {
    side?: "right" | "bottom";
    showCloseButton?: boolean;
    container?: React.ComponentProps<typeof Dialog.Portal>["container"];
  }) {
  const [popupContainer, setPopupContainer] = React.useState<HTMLDivElement | null>(null);
  return (
    <SheetPortal container={container}>
      <SheetOverlay />
      <Dialog.Content
        data-slot="sheet-content"
        data-side={side}
        onEscapeKeyDown={(event) => {
          if (isComboboxEscape(event)) event.preventDefault();
          else onEscapeKeyDown?.(event);
        }}
        {...props}
        className={cn(sheetContentVariants({ layout }))}
        style={undefined}
      >
        <OverlayAccessory draggable={side === "bottom" && showCloseButton} />
        <ComboboxPortalContainer value={popupContainer}>{children}</ComboboxPortalContainer>
        <div ref={setPopupContainer} data-slot="sheet-popups" className="contents" />
        {showCloseButton && (
          <span className="absolute top-3 right-3 flex max-sm:top-2 max-sm:right-2">
            <Dialog.Close data-slot="sheet-close" asChild>
              <Button variant="ghost" size="icon-sm" touchTarget="small">
                <XIcon />
                <span className="sr-only">Close</span>
              </Button>
            </Dialog.Close>
          </span>
        )}
      </Dialog.Content>
    </SheetPortal>
  );
}

function SheetTitle(props: Omit<React.ComponentProps<typeof Dialog.Title>, "className" | "style">) {
  return (
    <Dialog.Title
      {...props}
      data-slot="sheet-title"
      className="font-heading text-base font-medium wrap-anywhere text-foreground max-sm:pr-12"
      style={undefined}
    />
  );
}

export { Sheet, SheetContent, SheetTitle };
