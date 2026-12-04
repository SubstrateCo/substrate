import { mcpErrorMessage } from "./connection-labels";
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
import { Spinner } from "@/components/ui/spinner";

export type SignInState = {
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
  onCancel: () => void;
};

export function SignInBody({ name, pending, error }: { name: string } & SignInState) {
  if (error)
    return (
      <FormMessage
        error={mcpErrorMessage(error, `Signing in to ${name} didn't finish. Try again.`)}
      />
    );
  if (!pending) return null;
  return (
    <div role="status" className="flex items-start gap-3 rounded-lg border px-4 py-3">
      <Spinner aria-hidden="true" role="presentation" className="mt-0.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">Finish signing in in your browser.</p>
        <p className="text-muted-foreground">
          Substrate opened {name} in your browser. This window updates when you finish.
        </p>
      </div>
    </div>
  );
}

export function SignInFooter({
  pending,
  error,
  onRetry,
  onCancel,
  onClose,
}: SignInState & { onClose: () => void }) {
  return (
    <DialogFooter>
      <div className="flex w-full max-w-full min-w-0 flex-col-reverse gap-2 sm:w-auto sm:flex-row">
        {pending ? (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
            {error && (
              <Button type="button" onClick={onRetry}>
                Try again
              </Button>
            )}
          </>
        )}
      </div>
    </DialogFooter>
  );
}

/** Signing in to a saved connection. Closing the dialog stops a sign-in in progress. */
export function McpSignInDialog({
  name,
  state,
  onClose,
  onRestoreFocus,
}: {
  name: string;
  state: SignInState;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const close = () => (state.pending ? state.onCancel() : onClose());
  const modal = modalDialogProps({ onClose: close, onRestoreFocus });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>Sign in to {name}</DialogTitle>
          <DialogDescription>
            The agent uses your account to reach {name}. Substrate keeps the sign-in on this
            desktop.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <SignInBody name={name} {...state} />
        </DialogBody>
        <SignInFooter {...state} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
