import type {
  HarnessInstallAction,
  HarnessInstallStatus,
} from "@substrate/contracts/harness-runtime";

import type { ReactNode } from "react";

import { CommandStatus, type StatusLine } from "../command-status";
import { OutputLog } from "../output-log";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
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
import { TextLink } from "@/components/ui/text-link";
import { CircleAlert, CircleCheck, CircleSlash } from "lucide-react";

export type InstallDialogState =
  | { phase: "confirm"; command?: string; docsUrl?: string }
  | {
      phase: "job";
      status: HarnessInstallStatus | "starting";
      output: string;
      version?: string;
      error?: string;
    };

function verb(action: HarnessInstallAction) {
  return action === "install" ? "Install" : "Update";
}

function statusLine(
  label: string,
  action: HarnessInstallAction,
  state: Extract<InstallDialogState, { phase: "job" }>,
): StatusLine {
  switch (state.status) {
    case "starting":
    case "running":
      return {
        icon: <Spinner aria-hidden="true" />,
        text: action === "install" ? `Installing ${label}` : `Updating ${label}`,
      };
    case "succeeded":
      return {
        icon: <CircleCheck aria-hidden="true" className="text-success" />,
        text: `${label}${state.version ? ` ${state.version}` : ""} is ready. Connect your account next.`,
      };
    case "failed":
      return {
        icon: <CircleAlert aria-hidden="true" className="text-destructive" />,
        text: state.error ?? "It didn’t finish. Check the output and try again.",
      };
    case "cancelled":
      return { icon: <CircleSlash aria-hidden="true" />, text: "Cancelled" };
  }
}

function ConfirmBody({
  label,
  action,
  command,
  docsUrl,
  error,
}: {
  label: string;
  action: HarnessInstallAction;
  command?: string;
  docsUrl?: string;
  error: ReactNode;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {verb(action)} {label}?
        </DialogTitle>
        <DialogDescription>
          {action === "install"
            ? `Substrate runs ${label}’s official installer on this desktop. You use your own ${label} subscription.`
            : `Substrate runs ${label}’s own update command on this desktop.`}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {command ? (
          <CodeBlock size="sm">
            <CodeBlockContent aria-label="Command Substrate runs" wrap>
              {command}
            </CodeBlockContent>
          </CodeBlock>
        ) : (
          <p className="text-sm text-muted-foreground">
            Substrate can’t {action} {label} on this desktop.
          </p>
        )}
        {docsUrl && (
          <p className="text-sm">
            <TextLink href={docsUrl}>{label} setup guide</TextLink>
          </p>
        )}
        {error}
      </DialogBody>
    </>
  );
}

function JobBody({
  label,
  action,
  state,
  error,
}: {
  label: string;
  action: HarnessInstallAction;
  state: Extract<InstallDialogState, { phase: "job" }>;
  error: ReactNode;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {verb(action)} {label}
        </DialogTitle>
        <DialogDescription>Keep Substrate open until this finishes.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <CommandStatus status={statusLine(label, action, state)} />
        <OutputLog output={state.output} label={`${label} ${action} output`} />
        {error}
      </DialogBody>
    </>
  );
}

function InstallFooter({
  action,
  state,
  starting,
  onConfirm,
  onCancel,
  onRetry,
  onClose,
}: {
  action: HarnessInstallAction;
  state: InstallDialogState;
  starting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  if (state.phase === "confirm")
    return (
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <PendingButton
          type="button"
          pending={starting}
          disabled={!state.command}
          onClick={onConfirm}
        >
          {verb(action)}
        </PendingButton>
      </div>
    );
  if (state.status === "starting" || state.status === "running")
    return (
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    );
  const closeButton = (
    <Button type="button" variant="outline" onClick={onClose}>
      Close
    </Button>
  );
  if (state.status === "succeeded")
    return <div className="flex flex-col-reverse gap-2 sm:flex-row">{closeButton}</div>;
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row">
      {closeButton}
      <Button type="button" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function InstallDialog({
  label,
  action,
  state,
  error,
  starting,
  onConfirm,
  onCancel,
  onRetry,
  onClose,
}: {
  label: string;
  action: HarnessInstallAction;
  state: InstallDialogState;
  error?: Error | null;
  starting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const running =
    state.phase === "job" && (state.status === "starting" || state.status === "running");
  const message = (
    <FormMessage error={error} errorDescription={`We couldn’t ${action} ${label}. Try again.`} />
  );
  return (
    <Dialog open onOpenChange={(open) => !open && (running ? onCancel() : onClose())}>
      <DialogContent size="lg">
        {state.phase === "confirm" ? (
          <ConfirmBody
            label={label}
            action={action}
            command={state.command}
            docsUrl={state.docsUrl}
            error={message}
          />
        ) : (
          <JobBody label={label} action={action} state={state} error={message} />
        )}
        <DialogFooter>
          <InstallFooter
            action={action}
            state={state}
            starting={starting}
            onConfirm={onConfirm}
            onCancel={onCancel}
            onRetry={onRetry}
            onClose={onClose}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
