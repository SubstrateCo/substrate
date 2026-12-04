import type { McpConnectionTest, McpConnectionView } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { mcpErrorMessage } from "./connection-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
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
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";
import { mcpConnectionTestOptions } from "@/queries/agents/mcp-connections";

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

function TestResult({ result }: { result: McpConnectionTest }) {
  switch (result.status) {
    case "connected":
      return (
        <div className="grid min-w-0 gap-3">
          <p role="status">
            Connected{result.serverName ? ` to ${result.serverName}` : ""}.{" "}
            {result.tools.length === 1
              ? "The server has 1 tool."
              : `The server has ${result.tools.length} tools.`}
          </p>
          {result.tools.length > 0 && (
            <ul
              aria-label="Tools"
              className="grid max-h-72 min-w-0 divide-y overflow-y-auto overscroll-contain rounded-lg border"
            >
              {result.tools.map((tool) => (
                <li key={tool.name} className="grid min-w-0 gap-0.5 px-3 py-2">
                  <code className="text-xs font-medium wrap-anywhere">{tool.name}</code>
                  {tool.description && (
                    <p className="line-clamp-3 text-xs text-muted-foreground">{tool.description}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    case "sign-in-required":
      return <FormMessage error={result.message || "Sign in to use this server."} />;
    case "failed":
      return <FormMessage error={result.message || "The server didn't answer."} />;
  }
}

export function McpTestDialog({
  view,
  controller,
  onSignIn,
  onClose,
  onRestoreFocus,
}: {
  view: McpConnectionView;
  controller: McpConnectionsController | undefined;
  onSignIn: () => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const test = useQuery(
    mcpConnectionTestOptions(userId, organizationId, view.connection.id, controller),
  );
  const name = view.connection.name;
  const result = test.data;
  const pending = test.isFetching;
  const action =
    !pending && result?.status === "sign-in-required"
      ? { confirmLabel: "Sign in", onConfirm: onSignIn }
      : { confirmLabel: "Test again", onConfirm: () => void test.refetch() };
  let body = (
    <FormMessage error={mcpErrorMessage(test.error, "We couldn't run the test. Try again.")} />
  );
  if (pending)
    body = (
      <div role="status" className="flex items-center gap-3 text-muted-foreground">
        <Spinner aria-hidden="true" role="presentation" />
        Connecting to {name}.
      </div>
    );
  else if (result && !test.error) body = <TestResult result={result} />;
  return (
    <ConfirmDialog
      title={`Test ${name}`}
      description="Substrate connects to the server from this desktop and lists its tools."
      confirmDisabled={pending}
      {...action}
      cancelLabel="Close"
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    >
      {body}
    </ConfirmDialog>
  );
}
