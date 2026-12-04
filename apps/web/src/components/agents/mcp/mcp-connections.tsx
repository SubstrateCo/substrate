import type { McpConnectionView } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { ConfigurationStatus } from "../device/configuration-status";
import { AddConnectionDialog } from "./catalog/add-connection-dialog";
import { McpConnectionEditor } from "./editor/connection-editor";
import { mcpErrorMessage, usesOAuth } from "./connection-labels";
import type { ConnectionRowActions } from "./connection-row";
import { McpConnectionsSection } from "./connections-section";
import { McpSignInDialog, type SignInState } from "./sign-in-dialog";
import { McpTestDialog } from "./test-connection-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";
import {
  mcpCatalogLogosOptions,
  mcpConnectionsController,
  mcpConnectionsOptions,
  mcpConnectionTestOptions,
  useMcpConnectionMutations,
} from "@/queries/agents/mcp-connections";
import { toast } from "sonner";

type McpDialog =
  | { kind: "add" }
  | { kind: "edit"; view?: McpConnectionView }
  | { kind: "test"; view: McpConnectionView }
  | { kind: "signIn" }
  | { kind: "delete"; view: McpConnectionView };

function TestConnection({
  userId,
  organizationId,
  view,
  controller,
  onSignIn,
  onClose,
  onRestoreFocus,
}: {
  userId: string;
  organizationId: string;
  view: McpConnectionView;
  controller: McpConnectionsController | undefined;
  onSignIn: () => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const test = useQuery(
    mcpConnectionTestOptions(userId, organizationId, view.connection.id, controller),
  );
  return (
    <McpTestDialog
      name={view.connection.name}
      result={test.data}
      pending={test.isFetching}
      error={test.error}
      onRetry={() => void test.refetch()}
      onSignIn={onSignIn}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    />
  );
}

/** The agent's MCP page: the desktop's connections, which this agent uses, and their dialogs. */
export function McpConnections({
  agentId,
  homeDevice,
}: {
  agentId?: string;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const controller = mcpConnectionsController(organizationId, !!agentId && !!homeDevice?.current);
  const available = !!controller && !!agentId;
  const list = useQuery(mcpConnectionsOptions(userId, organizationId, controller));
  const logos = useQuery(mcpCatalogLogosOptions(userId, available ? controller : undefined)).data;
  const mutations = useMcpConnectionMutations(userId, organizationId, controller);
  const container = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<McpDialog>(container);
  const [signingIn, setSigningIn] = useState<{ id: string; name: string }>();
  const views = list.data ?? [];

  const closeDialog = () => {
    close();
    mutations.save.reset();
    mutations.remove.reset();
    mutations.signIn.reset();
    setSigningIn(undefined);
  };
  const startSignIn = (id: string, name: string) => {
    setSigningIn({ id, name });
    mutations.signIn.mutate(id, {
      onSuccess: () => {
        toast.success(`Signed in to ${name}.`);
        closeDialog();
      },
    });
  };
  const signIn: SignInState = {
    pending: mutations.signIn.isPending,
    error: mutations.signIn.error,
    onRetry: () => signingIn && startSignIn(signingIn.id, signingIn.name),
    onCancel: () => {
      if (signingIn) mutations.cancelSignIn.mutate(signingIn.id);
      closeDialog();
    },
  };
  const setAgent = (view: McpConnectionView, enabled: boolean) => {
    if (!agentId) return;
    const name = view.connection.name;
    mutations.setAgent.mutate(
      { agentId, connectionId: view.connection.id, enabled },
      {
        onSuccess: () =>
          toast.success(
            enabled ? `This agent now uses ${name}.` : `This agent no longer uses ${name}.`,
          ),
        onError: (error) =>
          toast.error(mcpErrorMessage(error, `We couldn't change ${name}. Try again.`)),
      },
    );
  };
  const actions: ConnectionRowActions = {
    onSignIn: (view) => {
      open({ kind: "signIn" });
      startSignIn(view.connection.id, view.connection.name);
    },
    onUse: (view) => setAgent(view, true),
    onStopUsing: (view) => setAgent(view, false),
    onTest: (view) => open({ kind: "test", view }),
    onEdit: (view) => open({ kind: "edit", view }),
    onSignOut: (view) =>
      mutations.signOut.mutate(view.connection.id, {
        onSuccess: () => toast.success(`Signed out of ${view.connection.name}.`),
        onError: (error) => toast.error(mcpErrorMessage(error, "We couldn't sign out. Try again.")),
      }),
    onDelete: (view) => open({ kind: "delete", view }),
  };

  let status = (
    <ConfigurationStatus
      available={available}
      agentId={agentId}
      homeDeviceName={homeDevice?.name}
      section="mcps"
      pending={list.isPending}
      error={null}
      onRetry={() => void list.refetch()}
    />
  );
  if (available && list.error)
    status = (
      <ErrorState
        variant="compact"
        title="Couldn't read this desktop's connections"
        onRetry={() => void list.refetch()}
      />
    );

  return (
    <div ref={container} tabIndex={-1}>
      <McpConnectionsSection
        agentId={agentId ?? ""}
        views={available ? list.data : undefined}
        logos={logos}
        available={available}
        status={status}
        busy={
          mutations.setAgent.isPending || mutations.remove.isPending || mutations.signOut.isPending
        }
        actions={actions}
        onAdd={() => open({ kind: "add" })}
      />
      {dialog?.kind === "add" && (
        <AddConnectionDialog
          addedCatalogIds={
            new Set(
              views.flatMap((view) =>
                view.connection.catalogId ? [view.connection.catalogId] : [],
              ),
            )
          }
          logos={logos}
          saving={mutations.save.isPending}
          saveError={mutations.save.error}
          signIn={signIn}
          onSave={(input, onSaved) =>
            mutations.save.mutate({ ...input, agentId }, { onSuccess: ({ id }) => onSaved(id) })
          }
          onResetSave={() => mutations.save.reset()}
          onSignIn={startSignIn}
          onAdded={(name) => {
            toast.success(`${name} added.`);
            closeDialog();
          }}
          onCustom={() => {
            mutations.save.reset();
            open({ kind: "edit" });
          }}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      )}
      {dialog?.kind === "edit" && (
        <McpConnectionEditor
          view={dialog.view}
          existingIds={views.map((view) => view.connection.id)}
          pending={mutations.save.isPending}
          error={mutations.save.error}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
          onSave={({ connection, secrets }) => {
            const editing = !!dialog.view;
            mutations.save.mutate(
              editing
                ? { connection, secrets }
                : { connection: { ...connection, id: undefined }, secrets, agentId },
              {
                onSuccess: ({ id }) => {
                  toast.success(
                    editing ? `${connection.name} saved.` : `${connection.name} added.`,
                  );
                  if (editing || !usesOAuth(connection)) return closeDialog();
                  mutations.save.reset();
                  open({ kind: "signIn" });
                  startSignIn(id, connection.name);
                },
              },
            );
          }}
        />
      )}
      {dialog?.kind === "signIn" && signingIn && (
        <McpSignInDialog
          name={signingIn.name}
          state={signIn}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      )}
      {dialog?.kind === "test" && (
        <TestConnection
          userId={userId}
          organizationId={organizationId}
          view={dialog.view}
          controller={controller}
          onSignIn={() => {
            open({ kind: "signIn" });
            startSignIn(dialog.view.connection.id, dialog.view.connection.name);
          }}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Delete ${dialog.view.connection.name} from this desktop?`}
          description="Agents that use it lose its tools. Its saved keys and sign-in are deleted."
          confirmLabel="Delete connection"
          destructive
          pending={mutations.remove.isPending}
          error={
            mutations.remove.error &&
            mcpErrorMessage(
              mutations.remove.error,
              "We couldn't delete this connection. Try again.",
            )
          }
          onRestoreFocus={restoreFocus}
          onConfirm={() =>
            mutations.remove.mutate(dialog.view.connection.id, {
              onSuccess: () => {
                toast.success(`${dialog.view.connection.name} deleted.`);
                closeDialog();
              },
            })
          }
          onClose={closeDialog}
        />
      )}
    </div>
  );
}
