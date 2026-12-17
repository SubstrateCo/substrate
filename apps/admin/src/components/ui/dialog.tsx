import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay(
  props: Omit<React.ComponentProps<typeof DialogPrimitive.Overlay>, "className" | "style">,
) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      {...props}
      className="fixed inset-0 isolate z-50 bg-overlay duration-200 ease-out data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0"
      style={undefined}
    />
  );
}

/**
 * Focus returns to the element that had it when the dialog opened, so a dialog that is mounted by
 * state (a confirm, a menu action) hands focus back like one with a `DialogTrigger`. If that
 * element is gone, such as a menu item, Radix's default applies; pass `onCloseAutoFocus` and call
 * `event.preventDefault()` to focus a stable launcher instead.
 */
function DialogContent({
  children,
  showCloseButton = true,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Content>, "className" | "style"> & {
  showCloseButton?: boolean;
}) {
  const opener = React.useRef<Element | null>(null);
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        {...props}
        className="fixed top-dialog-top left-1/2 z-50 flex max-h-dialog-height w-overlay-width max-w-lg -translate-x-1/2 flex-col rounded-xl border bg-popover text-sm text-popover-foreground shadow-floating duration-200 ease-out outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0 data-closed:zoom-out-97 [&>form]:contents"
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
        style={undefined}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-4 right-4 max-sm:top-2 max-sm:right-2 max-sm:size-11"
              size="icon-sm"
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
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

function DialogBody(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="dialog-body"
      {...props}
      className="grid min-h-0 min-w-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain px-5 pb-5 max-sm:px-4 max-sm:pb-4"
      style={undefined}
    />
  );
}

function DialogFooter({ className, ...props }: Omit<React.ComponentProps<"div">, "style">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex shrink-0 flex-col-reverse gap-2 rounded-b-xl border-t bg-inset px-5 py-3 max-sm:px-4 sm:flex-row sm:items-center sm:justify-end max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-11 max-sm:[&_button]:whitespace-normal max-sm:[@media(max-height:500px)]:[&>div]:grid max-sm:[@media(max-height:500px)]:[&>div]:grid-cols-2",
        className,
      )}
      {...props}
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
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
};
