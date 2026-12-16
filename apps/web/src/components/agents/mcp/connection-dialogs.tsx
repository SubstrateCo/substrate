import type { McpConnectionTest, McpConnectionView } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { mcpErrorMessage, usesOAuth } from "./connection-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";
import { mcpConnectionTestOptions } from "@/queries/agents/mcp-connections";

function SignInBody({
  name,
  pending,
  error,
}: {
  name: string;
  pending: boolean;
  error: Error | null;
}) {
  if (error)
    return (
      <FormMessage
        error={mcpErrorMessage(error, `Signing in to ${name} didn't finish. Try again.`)}
      />
    );
  if (!pending) return null;
  return (
    <div role="status" className="flex items-start gap-3 rounded-lg border px-4 py-3">
      <span className="mt-0.5 flex shrink-0">
        <Spinner aria-hidden="true" role="presentation" />
      </span>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">Finish signing in in your browser.</p>
        <p className="text-muted-foreground">
          Substrate opened {name} in your browser. This window updates when you finish.
        </p>
      </div>
    </div>
  );
}

export function McpSignIn({
  name,
  added,
  pending,
  error,
  onRetry,
  onClose,
}: {
  name: string;
  added: boolean;
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Sign in to {name}</DialogTitle>
        <DialogDescription>
          {added
            ? `${name} is added. Sign in so the agent can use it.`
            : `The agent uses your account to reach ${name}. Substrate keeps the sign-in on this desktop.`}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <SignInBody name={name} pending={pending} error={error} />
      </DialogBody>
      <DialogFooter>
        <div className="flex w-full max-w-full min-w-0 flex-col-reverse gap-2 sm:w-auto sm:flex-row">
          <Button type="button" variant="outline" onClick={onClose}>
            {pending ? "Cancel" : "Close"}
          </Button>
          {!pending && error && (
            <Button type="button" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      </DialogFooter>
    </>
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
  onEdit,
  onClose,
  onRestoreFocus,
}: {
  view: McpConnectionView;
  controller: McpConnectionsController | undefined;
  onSignIn: () => void;
  onEdit: () => void;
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
  const credentialsAction = usesOAuth(view.connection)
    ? { confirmLabel: "Sign in", onConfirm: onSignIn }
    : { confirmLabel: "Edit connection", onConfirm: onEdit };
  const action =
    !pending && result?.status === "sign-in-required"
      ? credentialsAction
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
