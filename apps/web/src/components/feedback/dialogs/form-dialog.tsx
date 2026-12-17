import type { KeyboardEventHandler, ReactNode } from "react";

import { FormMessage } from "./form-message";
import { keepFocusOnPointerDown } from "./keep-focus";
import { modalDialogProps } from "./modal-dialog";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { NativeValidationScope } from "@/components/forms/native-form";
import { useNativeValidation } from "@/components/forms/use-native-validation";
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
import { FieldSet } from "@/components/ui/field";

export function FormDialog({
  title,
  saveLabel,
  description,
  children,
  pending,
  onClose,
  onSubmit,
  error,
  onRestoreFocus,
  size = "default",
  disabled = false,
  errorDescription,
  status,
  onKeyDown,
  nativeValidation = false,
}: {
  title: string;
  saveLabel: string;
  description?: ReactNode;
  children: ReactNode;
  pending: boolean;
  onClose: () => void;
  onSubmit: (form: FormData) => Promise<void> | void;
  error?: Error | string | null;
  errorDescription?: string;
  onRestoreFocus?: () => void;
  size?: "default" | "lg";
  disabled?: boolean;
  status?: string | null;
  onKeyDown?: KeyboardEventHandler<HTMLFormElement>;
  nativeValidation?: boolean;
}) {
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus });
  const validation = useNativeValidation();
  return (
    <Dialog {...modal.root}>
      <DialogContent size={size} {...modal.content}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          onKeyDown={onKeyDown}
          {...(nativeValidation
            ? { onInvalidCapture: validation.onInvalid, onInput: validation.onInput }
            : { noValidate: true })}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            void onSubmit(new FormData(event.currentTarget));
          }}
        >
          <DialogBody>
            <FieldSet disabled={pending}>
              {nativeValidation ? (
                <NativeValidationScope validation={validation}>{children}</NativeValidationScope>
              ) : (
                children
              )}
            </FieldSet>
            <FormMessage error={error} errorDescription={errorDescription} />
          </DialogBody>
          <DialogFooter>
            <section
              className={`flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center ${status !== undefined ? "sm:flex-wrap sm:justify-between" : "sm:justify-end"}`}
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
                <Button
                  type="button"
                  size="wrap"
                  variant="outline"
                  disabled={pending}
                  onPointerDown={keepFocusOnPointerDown}
                  onClick={onClose}
                >
                  Cancel
                </Button>
                <PendingButton type="submit" size="wrap" disabled={disabled} pending={pending}>
                  {saveLabel}
                </PendingButton>
              </div>
            </section>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
