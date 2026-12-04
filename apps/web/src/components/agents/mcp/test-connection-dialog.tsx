import type { McpConnectionTest } from "@substrate/contracts/harness-runtime";

import { mcpErrorMessage } from "./connection-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Spinner } from "@/components/ui/spinner";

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

function TestBody({
  name,
  result,
  pending,
  error,
}: {
  name: string;
  result: McpConnectionTest | undefined;
  pending: boolean;
  error: Error | null;
}) {
  if (pending)
    return (
      <div role="status" className="flex items-center gap-3 text-muted-foreground">
        <Spinner aria-hidden="true" role="presentation" />
        Connecting to {name}.
      </div>
    );
  if (result && !error) return <TestResult result={result} />;
  return <FormMessage error={mcpErrorMessage(error, "We couldn't run the test. Try again.")} />;
}

export function McpTestDialog({
  name,
  result,
  pending,
  error,
  onRetry,
  onSignIn,
  onClose,
  onRestoreFocus,
}: {
  name: string;
  result: McpConnectionTest | undefined;
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
  onSignIn: () => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const action =
    !pending && result?.status === "sign-in-required"
      ? { confirmLabel: "Sign in", onConfirm: onSignIn }
      : { confirmLabel: "Test again", onConfirm: onRetry };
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
      <TestBody name={name} result={result} pending={pending} error={error} />
    </ConfirmDialog>
  );
}
