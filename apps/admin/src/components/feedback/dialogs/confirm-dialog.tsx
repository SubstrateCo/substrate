import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "cn";

type ConfirmAction =
  | { confirmLabel?: undefined; onConfirm?: undefined }
  | { confirmLabel: string; onConfirm: () => void };

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = false,
  confirmDisabled = false,
  pending = false,
  error,
  errorDescription,
  onConfirm,
  onClose,
  onRestoreFocus,
  status,
  children,
}: ConfirmAction & {
  title: string;
  description: ReactNode;
  cancelLabel?: string;
  destructive?: boolean;
  confirmDisabled?: boolean;
  pending?: boolean;
  error?: Error | string | null;
  errorDescription?: string;
  onClose: () => void;
  onRestoreFocus?: () => void;
  status?: string;
  children?: ReactNode;
}) {
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {(children || error) && (
          <DialogBody>
            {children}
            <FormMessage error={error} errorDescription={errorDescription} />
          </DialogBody>
        )}
        <DialogFooter>
          <section
            className={cn(
              "flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end",
              status !== undefined && "sm:flex-wrap sm:justify-between",
            )}
          >
            {status !== undefined && (
              <p
                className="min-w-0 text-sm wrap-anywhere text-muted-foreground sm:flex-1"
                aria-live="polite"
              >
                {status}
              </p>
            )}
            <div className="flex w-full max-w-full min-w-0 flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:flex-wrap max-sm:[@media(max-height:500px)]:grid max-sm:[@media(max-height:500px)]:grid-cols-2">
              <Button size="wrap" variant="outline" disabled={pending} onClick={onClose}>
                {confirmLabel ? cancelLabel : "Close"}
              </Button>
              {confirmLabel && (
                <PendingButton
                  size="wrap"
                  variant={destructive ? "destructive" : "default"}
                  disabled={confirmDisabled}
                  pending={pending}
                  onClick={onConfirm}
                >
                  {confirmLabel}
                </PendingButton>
              )}
            </div>
          </section>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
