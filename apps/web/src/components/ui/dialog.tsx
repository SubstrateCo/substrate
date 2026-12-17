import * as React from "react";

import { Button } from "@/components/ui/button";
import { ComboboxPortalContainer, isComboboxEscape } from "@/components/ui/combobox";
import { OverlayAccessory } from "@/components/ui/overlay-accessory";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger(
  props: Omit<React.ComponentProps<typeof DialogPrimitive.Trigger>, "className" | "style">,
) {
  return (
    <DialogPrimitive.Trigger
      {...props}
      data-slot="dialog-trigger"
      className={undefined}
      style={undefined}
    />
  );
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose(
  props: Omit<React.ComponentProps<typeof DialogPrimitive.Close>, "className" | "style">,
) {
  return (
    <DialogPrimitive.Close
      {...props}
      data-slot="dialog-close"
      className={undefined}
      style={undefined}
    />
  );
}

function DialogOverlay({
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Overlay>, "className" | "style">) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      {...props}
      className={cn(
        "fixed inset-0 isolate z-50 bg-overlay duration-200 ease-out data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0",
      )}
      style={undefined}
    />
  );
}

const dialogContentVariants = cva(
  "fixed top-dialog-top left-1/2 z-50 flex max-h-dialog-height w-overlay-width -translate-x-1/2 flex-col rounded-xl border bg-popover text-sm text-popover-foreground shadow-floating duration-200 ease-out outline-none max-md:top-auto max-md:bottom-(--phone-keyboard,0px) max-md:max-h-(--phone-dialog-height,var(--spacing-dialog-height)) max-md:w-full max-md:rounded-b-none max-md:pb-safe-0 max-md:ease-drawer data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 max-md:data-open:zoom-in-100 max-md:data-open:slide-in-from-bottom-full data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0 data-closed:zoom-out-97 max-md:data-closed:zoom-out-100 max-md:data-closed:slide-out-to-bottom-full [&>form]:contents",
  {
    variants: {
      size: {
        default: "max-w-lg",
        lg: "max-w-2xl",
      },
      layout: {
        default: "",
        viewer:
          "dark inset-0 top-0! left-0! h-full! max-h-none! w-full! max-w-none! translate-x-0 overflow-hidden rounded-none! border-0! bg-background! text-foreground! shadow-none! lg:top-1/10! lg:left-1/10! lg:h-4/5! lg:w-4/5! lg:rounded-xl! lg:border! lg:shadow-floating!",
        palette: "animate-none overflow-hidden data-open:animate-none data-closed:animate-none",
        prompt:
          "group/dialog-prompt max-md:has-[textarea:focus]:h-(--phone-dialog-height,100dvh) max-md:has-[textarea:focus]:max-h-(--phone-dialog-height,100dvh)",
      },
    },
    defaultVariants: { size: "default", layout: "default" },
  },
);

/**
 * Focus returns to the element that had it when the dialog opened, so a dialog that is mounted by
 * state (a confirm, a menu action) hands focus back like one with a `DialogTrigger`. If that
 * element is gone, such as a menu item, Radix's default applies; pass `onCloseAutoFocus` and call
 * `event.preventDefault()` to focus a stable launcher instead.
 */
function DialogContent({
  children,
  size,
  layout,
  showCloseButton = true,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Content>, "className" | "style"> &
  VariantProps<typeof dialogContentVariants> & {
    showCloseButton?: boolean;
  }) {
  // The content does not clip, so a combobox popup that renders inside it can reach past its edges.
  const opener = React.useRef<Element | null>(null);
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        onEscapeKeyDown={(event) => {
          if (isComboboxEscape(event)) event.preventDefault();
          else onEscapeKeyDown?.(event);
        }}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          const target = opener.current;
          opener.current = null;
          if (event.defaultPrevented) return;
          if (target instanceof HTMLElement && target !== document.body && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
        {...props}
        className={cn(dialogContentVariants({ size, layout }))}
        style={undefined}
      >
        <OverlayAccessory draggable={showCloseButton} />
        <ComboboxPortalContainer value={container}>{children}</ComboboxPortalContainer>
        <div ref={setContainer} data-slot="dialog-popups" className="contents" />
        {showCloseButton && (
          <span className="absolute top-4 right-4 flex max-sm:top-2 max-sm:right-2">
            <DialogPrimitive.Close data-slot="dialog-close" asChild>
              <Button variant="ghost" size="icon-sm" touchTarget="small">
                <XIcon />
                <span className="sr-only">Close</span>
              </Button>
            </DialogPrimitive.Close>
          </span>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="dialog-header"
      {...props}
      className="flex shrink-0 flex-col gap-1.5 px-5 pt-5 pb-4 max-sm:px-4 max-sm:pt-4 max-sm:pb-3"
      style={undefined}
    />
  );
}

const dialogBodyVariants = cva(
  "grid min-h-0 min-w-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain px-5 pb-5 max-md:group-has-[textarea:focus]/dialog-prompt:flex max-md:group-has-[textarea:focus]/dialog-prompt:flex-col max-sm:px-4 max-sm:pb-4",
  {
    variants: {
      scrollInset: {
        default: "",
        compact: "scroll-py-1",
      },
    },
    defaultVariants: { scrollInset: "default" },
  },
);

function DialogBody({
  scrollInset,
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof dialogBodyVariants>) {
  return (
    <div
      data-slot="dialog-body"
      {...props}
      className={cn(dialogBodyVariants({ scrollInset }))}
      style={undefined}
    />
  );
}

function DialogFooter(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="dialog-footer"
      {...props}
      className="flex shrink-0 flex-col-reverse gap-2 rounded-b-xl border-t bg-inset px-5 py-3 max-sm:px-4 sm:flex-row sm:items-center sm:justify-end max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-11 max-sm:[&_button]:whitespace-normal max-sm:[@media(max-height:500px)]:[&>div]:grid max-sm:[@media(max-height:500px)]:[&>div]:grid-cols-2"
      style={undefined}
    />
  );
}

function DialogTitle(
  props: Omit<React.ComponentProps<typeof DialogPrimitive.Title>, "className" | "style">,
) {
  return (
    <DialogPrimitive.Title
      {...props}
      data-slot="dialog-title"
      className="pr-8 font-heading text-base leading-snug font-medium wrap-anywhere max-sm:pr-11"
      style={undefined}
    />
  );
}

function DialogDescription(
  props: Omit<React.ComponentProps<typeof DialogPrimitive.Description>, "className" | "style">,
) {
  return (
    <DialogPrimitive.Description
      {...props}
      data-slot="dialog-description"
      className="text-sm wrap-anywhere text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground"
      style={undefined}
    />
  );
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
};
