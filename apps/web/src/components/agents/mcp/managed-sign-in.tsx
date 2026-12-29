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

export function signInPollInterval(openedAt: number | undefined) {
  return openedAt && Date.now() - openedAt < 10 * 60_000 ? 2000 : false;
}

export function ManagedSignIn(props: {
  title: string;
  description: string;
  closeLabel: string;
  pending?: boolean;
  error: Error | null;
  url?: string;
  openedAt?: number;
  setOpenedAt: (time: number | undefined) => void;
  retryLabel?: string;
  retryDisabled: boolean;
  onRetry: () => void;
  onClose: () => void;
}) {
  const modal = modalDialogProps(props);
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>
            {props.openedAt
              ? "Finish signing in through your browser. If you canceled or the link expired, get a new link."
              : props.description}
          </DialogDescription>
        </DialogHeader>
        {props.error && (
          <DialogBody>
            <FormMessage error={props.error} />
          </DialogBody>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            {props.closeLabel}
          </Button>
          {props.url && !props.openedAt ? (
            <Button externalHref={props.url} onClick={() => props.setOpenedAt(Date.now())}>
              Continue in your browser
            </Button>
          ) : (
            <Button
              disabled={props.retryDisabled}
              onClick={() => {
                props.setOpenedAt(undefined);
                props.onRetry();
              }}
            >
              {!props.openedAt && props.retryLabel ? props.retryLabel : "Get a new link"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
