import { maxMcpConnections, type McpConnectionView } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { DesktopResourceBoundary } from "../device/configuration-page";
import { AddConnection } from "./add-connection-dialog";
import { DesktopConnectionBadge } from "./connection-badge";
import { McpSignIn, McpTestDialog, type CredentialChallenge } from "./connection-dialogs";
import { McpConnectionEditor } from "./connection-editor";
import {
  connectionDetail,
  connectionStatus,
  mcpErrorMessage,
  needsSignIn,
  useCatalogLogos,
  useDesktopSignIn,
  usesOAuth,
} from "./connection-labels";
import { ConnectionRow } from "./connection-row";
import { ConnectionsView } from "./connections-view";
import { DevicePicker } from "@/components/devices/device-picker";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { mcpConnectionsOptions, useMcpConnectionMutations } from "@/queries/agents/mcp-connections";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { LogOut, Pencil, PlugZap, Trash2 } from "lucide-react";
import { toast } from "sonner";

type McpDialog =
  | { kind: "add" | "signIn" }
  | { kind: "edit"; view?: McpConnectionView; challenge?: CredentialChallenge }
  | { kind: "test" | "delete"; view: McpConnectionView }
  | { kind: "prompt"; id: string; name: string };

/** Manage device-local connections without assigning them to an agent. */
export function McpConnections({ mobileActions }: { mobileActions: HTMLDivElement | null }) {
  useDeviceRuntime();
  const { userId, organizationId } = useWorkspaceScope();
  const controller = desktopMcpConnections(organizationId);
  const available = !!controller;
  const list = useQuery(mcpConnectionsOptions(userId, organizationId, controller));
  const logos = useCatalogLogos();
  const mutations = useMcpConnectionMutations(userId, organizationId, controller);
  const container = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<McpDialog>(container);
  const views = available ? (list.data ?? []) : [];
  const busy = mutations.remove.isPending || mutations.signOut.isPending;

  const resetMutations = () => {
    close();
    mutations.save.reset();
    mutations.remove.reset();
    mutations.signIn.reset();
  };
  const signIn = useDesktopSignIn(mutations, resetMutations);
  const closeDialog = () => {
    resetMutations();
    signIn.clear();
  };
  const dismiss = () => {
    signIn.cancel();
    closeDialog();
  };
  const signInTo = (id: string, name: string) => {
    open({ kind: "signIn" });
    signIn.start(id, name);
  };
  const modal = modalDialogProps({
    pending: mutations.save.isPending,
    onClose: dismiss,
    onRestoreFocus: restoreFocus,
  });

  const confirmDialog = () => {
    if (dialog?.kind === "prompt") {
      return (
        <ConfirmDialog
          title={`Sign in to ${dialog.name}`}
          description="This server requires browser sign-in before your agent can use it."
          cancelLabel="Later"
          confirmLabel="Sign in"
          onConfirm={() => signInTo(dialog.id, dialog.name)}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      );
    }
    if (dialog?.kind === "delete") {
      return (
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
          onConfirm={() =>
            mutations.remove.mutate(dialog.view.connection.id, {
              onSuccess: () => {
                toast.success(`${dialog.view.connection.name} deleted.`);
                closeDialog();
              },
            })
          }
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      );
    }
    return null;
  };

  return (
    <div ref={container} tabIndex={-1}>
      <div className="mb-3 flex justify-end">
        <DevicePicker organizationId={organizationId} />
      </div>
      <DesktopResourceBoundary
        available={available}
        unavailableTitle="Device unavailable"
        unavailableDescription="Choose an online device with access to this workspace, or connect one in Settings."
        error={!!list.error && !list.data}
        errorTitle="Couldn't read this device’s connections"
        onRetry={() => void list.refetch()}
        loading={list.isPending}
        loadingView={
          <p role="status" className="text-sm text-muted-foreground">
            Loading device connections…
          </p>
        }
      >
        <ConnectionsView
          scope="desktop"
          mobileActions={mobileActions}
          items={views}
          canCreate={available && !!list.data}
          atLimit={views.length >= maxMcpConnections}
          onCustom={() => open({ kind: "edit" })}
          onBrowse={() => open({ kind: "add" })}
          searchFields={({ connection }) => [connection.name, connectionDetail(connection).target]}
          renderRow={(view) => {
            const { connection } = view;
            const detail = connectionDetail(connection);
            const status = connectionStatus(view);
            return (
              <ConnectionRow
                key={connection.id}
                picture={<DesktopConnectionBadge view={view} logos={logos} />}
                name={connection.name}
                detail={`${status?.label ?? detail.kind} · ${detail.target}`}
                primary={
                  needsSignIn(view) && (
                    <Button
                      type="button"
                      size="sm"
                      aria-label={`Sign in to ${connection.name}`}
                      disabled={busy}
                      onClick={() => signInTo(connection.id, connection.name)}
                    >
                      Sign in
                    </Button>
                  )
                }
              >
                <DropdownMenuItem disabled={busy} onSelect={() => open({ kind: "test", view })}>
                  <PlugZap /> Test connection
                </DropdownMenuItem>
                <DropdownMenuItem disabled={busy} onSelect={() => open({ kind: "edit", view })}>
                  <Pencil /> Edit
                </DropdownMenuItem>
                {usesOAuth(connection) && view.signIn === "signed-in" && (
                  <DropdownMenuItem
                    disabled={busy}
                    onSelect={() =>
                      mutations.signOut.mutate(connection.id, {
                        onSuccess: () => toast.success(`Signed out of ${connection.name}.`),
                        onError: (error) =>
                          toast.error(mcpErrorMessage(error, "We couldn't sign out. Try again.")),
                      })
                    }
                  >
                    <LogOut /> Sign out
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={busy}
                  variant="destructive"
                  onSelect={() => open({ kind: "delete", view })}
                >
                  <Trash2 /> Delete from this desktop
                </DropdownMenuItem>
              </ConnectionRow>
            );
          }}
        />
      </DesktopResourceBoundary>
      {(dialog?.kind === "add" || dialog?.kind === "signIn") && (
        <Dialog {...modal.root}>
          <DialogContent {...modal.content}>
            {signIn.target ? (
              <McpSignIn
                name={signIn.target.name}
                added={dialog.kind === "add"}
                pending={mutations.signIn.isPending}
                error={mutations.signIn.error}
                onRetry={signIn.retry}
                onClose={dismiss}
              />
            ) : (
              <AddConnection
                addedCatalogIds={
                  new Set(views.flatMap(({ connection }) => connection.catalogId ?? []))
                }
                logos={logos}
                saving={mutations.save.isPending}
                saveError={mutations.save.error}
                onSave={(input, name, wantsSignIn) =>
                  mutations.save.mutate(input, {
                    onSuccess: (saved) => {
                      if ("credentialsRequired" in saved) return;
                      if (wantsSignIn) return signIn.start(saved.id, name);
                      toast.success(`${name} added.`);
                      closeDialog();
                    },
                  })
                }
                onResetSave={mutations.save.reset}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
      {dialog?.kind === "edit" && (
        <McpConnectionEditor
          view={dialog.view}
          challenge={dialog.challenge}
          onBack={() => {
            mutations.save.reset();
            open({ kind: "edit", view: dialog.view });
          }}
          existingIds={views.map((view) => view.connection.id)}
          pending={mutations.save.isPending}
          error={mutations.save.error}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
          onSave={({ connection, secrets, discoverAuth }) => {
            const editing = !!dialog.view;
            mutations.save.mutate(
              editing
                ? { connection, secrets, discoverAuth }
                : { connection: { ...connection, id: undefined }, secrets, discoverAuth },
              {
                onSuccess: (saved) => {
                  if ("credentialsRequired" in saved) {
                    open({
                      ...dialog,
                      challenge: { scheme: saved.credentialsRequired, connection },
                    });
                    return;
                  }
                  const needsPrompt =
                    saved.signInRequired ||
                    (usesOAuth(connection) && dialog.view?.signIn !== "signed-in");
                  if (needsPrompt) {
                    mutations.save.reset();
                    open({ kind: "prompt", id: saved.id, name: connection.name });
                    return;
                  }
                  toast.success(
                    editing ? `${connection.name} saved.` : `${connection.name} added.`,
                  );
                  closeDialog();
                },
              },
            );
          }}
        />
      )}
      {confirmDialog()}
      {dialog?.kind === "test" && (
        <McpTestDialog
          view={dialog.view}
          controller={controller}
          onSignIn={() => signInTo(dialog.view.connection.id, dialog.view.connection.name)}
          onEdit={() => open({ kind: "edit", view: dialog.view })}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      )}
    </div>
  );
}
