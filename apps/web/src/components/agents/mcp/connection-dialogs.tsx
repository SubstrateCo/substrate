import {
  catalogTokenForUrl,
  type McpConnection,
  type McpConnectionTest,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { mcpErrorMessage, useFormFields, usesOAuth } from "./connection-labels";
import { TextField } from "./form-fields";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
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
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";
import { mcpConnectionTestOptions } from "@/queries/agents/mcp-connections";

type McpSignInProps = {
  name: string;
  added: boolean;
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
  onClose: () => void;
};

export function McpSignIn(props: McpSignInProps) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Sign in to {props.name}</DialogTitle>
        <DialogDescription>
          {props.added
            ? `${props.name} is added. Sign in so the agent can use it.`
            : `The agent uses your account to reach ${props.name}. Substrate keeps the sign-in on this desktop.`}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {props.error && (
          <FormMessage
            error={mcpErrorMessage(
              props.error,
              `Signing in to ${props.name} didn't finish. Try again.`,
            )}
          />
        )}
        {!props.error && props.pending && (
          <div role="status" className="flex items-start gap-3 rounded-lg border px-4 py-3">
            <span className="mt-0.5 flex shrink-0">
              <Spinner aria-hidden="true" role="presentation" />
            </span>
            <div className="min-w-0 space-y-1">
              <p className="font-medium">Finish signing in in your browser.</p>
              <p className="text-muted-foreground">
                Substrate opened {props.name} in your browser. This window updates when you finish.
              </p>
            </div>
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <div className="flex w-full max-w-full min-w-0 flex-col-reverse gap-2 sm:w-auto sm:flex-row">
          <Button type="button" variant="outline" onClick={props.onClose}>
            {props.pending ? "Cancel" : "Close"}
          </Button>
          {!props.pending && props.error && (
            <Button type="button" onClick={props.onRetry}>
              Try again
            </Button>
          )}
        </div>
      </DialogFooter>
    </>
  );
}

export function McpSignInDialog(props: McpSignInProps) {
  const modal = modalDialogProps({ pending: false, onClose: props.onClose });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <McpSignIn {...props} />
      </DialogContent>
    </Dialog>
  );
}

function TestResult({ result }: { result: McpConnectionTest }) {
  if (result.status !== "connected") {
    const fallback =
      result.status === "sign-in-required"
        ? "Sign in to use this server."
        : "The server didn't answer.";
    return <FormMessage error={result.message || fallback} />;
  }
  const count = result.tools.length;
  return (
    <div className="grid min-w-0 gap-3">
      <p role="status">
        Connected{result.serverName ? ` to ${result.serverName}` : ""}. The server has {count}{" "}
        {count === 1 ? "tool" : "tools"}.
      </p>
      {count > 0 && (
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
}

export function McpTestDialog(props: {
  view: McpConnectionView;
  controller: McpConnectionsController | undefined;
  onSignIn: () => void;
  onEdit: () => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const test = useQuery(
    mcpConnectionTestOptions(userId, organizationId, props.view.connection.id, props.controller),
  );
  const { name } = props.view.connection;
  const result = test.data;
  const pending = test.isFetching;
  let action = {
    confirmLabel: "Test again",
    onConfirm: () => {
      void test.refetch();
    },
  };
  if (!pending && result?.status === "sign-in-required") {
    action = usesOAuth(props.view.connection)
      ? { confirmLabel: "Sign in", onConfirm: props.onSignIn }
      : { confirmLabel: "Edit connection", onConfirm: props.onEdit };
  }
  let body: ReactNode;
  if (pending) {
    body = (
      <div role="status" className="flex items-center gap-3 text-muted-foreground">
        <Spinner aria-hidden="true" role="presentation" />
        Connecting to {name}.
      </div>
    );
  } else if (result && !test.error) {
    body = <TestResult result={result} />;
  } else {
    body = (
      <FormMessage error={mcpErrorMessage(test.error, "We couldn't run the test. Try again.")} />
    );
  }
  return (
    <ConfirmDialog
      title={`Test ${name}`}
      description="Substrate connects to the server from this desktop and lists its tools."
      confirmDisabled={pending}
      {...action}
      cancelLabel="Close"
      onClose={props.onClose}
      onRestoreFocus={props.onRestoreFocus}
    >
      {body}
    </ConfirmDialog>
  );
}

export type CredentialChallenge = {
  scheme: "basic" | "bearer" | "catalog";
  connection: McpConnection;
};

export function ServerCredentials(props: {
  challenge: CredentialChallenge & { connection: Exclude<McpConnection, { transport: "stdio" }> };
  pending: boolean;
  error?: Error | null;
  onClose: () => void;
  onRestoreFocus?: () => void;
  onBack: () => void;
  onSubmit: (header: string, value: string) => void;
}) {
  const f = useFormFields({ username: "", secret: "" });
  const { scheme, connection } = props.challenge;
  const basic = scheme === "basic";
  const catalog = scheme === "catalog" ? catalogTokenForUrl(connection.url) : undefined;
  const prefix = catalog?.prefix ?? "Bearer ";
  const raw = f.values.secret.trim();
  const token = prefix === "Bearer " ? raw.replace(/^Bearer\s+/i, "") : raw;
  const invalidName = basic && f.values.username.includes(":");
  const disabled = basic ? !f.values.username || invalidName || !f.values.secret : !token;
  return (
    <FormDialog
      title={`Connect to ${connection.name}`}
      description={`Enter credentials for ${new URL(connection.url).origin}. Substrate stores them in this desktop’s vault.`}
      saveLabel="Connect"
      pending={props.pending}
      disabled={disabled}
      error={
        props.error ? mcpErrorMessage(props.error, "Could not verify your credentials.") : null
      }
      onClose={props.onClose}
      onRestoreFocus={props.onRestoreFocus}
      onSubmit={() => {
        if (disabled) return;
        if (basic) {
          const bytes = new TextEncoder().encode(`${f.values.username}:${f.values.secret}`);
          props.onSubmit("Authorization", `Basic ${btoa(String.fromCharCode(...bytes))}`);
        } else {
          props.onSubmit(catalog?.header ?? "Authorization", `${prefix}${token}`);
        }
      }}
    >
      {basic && (
        <TextField
          {...f.bind("username")}
          label="Username"
          required
          maxLength={512}
          error={invalidName ? "A username cannot contain a colon." : undefined}
        />
      )}
      <TextField
        {...f.bind("secret")}
        label={basic ? "Password" : (catalog?.label ?? "Access token")}
        description={
          catalog && (
            <TextLink href={catalog.setupUrl}>Get your {catalog.label.toLowerCase()}</TextLink>
          )
        }
        type="password"
        required
        maxLength={basic ? 4000 : 19993}
      />
      <div className="flex w-fit shrink-0">
        <Button type="button" variant="outline" size="sm" onClick={props.onBack}>
          Back to server settings
        </Button>
      </div>
    </FormDialog>
  );
}
