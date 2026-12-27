import {
  maxMcpConnections,
  mcpCatalogEntry,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { CatalogRow } from "../catalog/catalog-row";
import { DesktopResourceBoundary } from "../device/configuration-page";
import { matchesSearch } from "../device/configuration-sections";
import { AddConnection } from "./add-connection-dialog";
import { ConnectionBadge } from "./connection-badge";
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
import { resolveDevice } from "@/api/device/runtime";
import { DevicePicker } from "@/components/devices/device-picker";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { PageToolbar } from "@/components/layout/page-layout";
import { SettingsList, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { mcpConnectionsOptions, useMcpConnectionMutations } from "@/queries/agents/mcp-connections";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { LogOut, Pencil, PlugZap, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

type McpDialog =
  | { kind: "add" | "signIn" }
  | { kind: "edit"; view?: McpConnectionView; challenge?: CredentialChallenge }
  | { kind: "test" | "delete"; view: McpConnectionView }
  | { kind: "prompt"; id: string; name: string };

/** Manage device-local connections without assigning them to an agent. */
export function McpConnections() {
  useDeviceRuntime();
  const { userId, organizationId } = useWorkspaceScope();
  const controller = desktopMcpConnections(organizationId);
  const legacy = resolveDevice(organizationId).kind === "legacy";
  const available = !!controller;
  const list = useQuery(mcpConnectionsOptions(userId, organizationId, controller));
  const logos = useCatalogLogos();
  const mutations = useMcpConnectionMutations(userId, organizationId, controller);
  const container = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<McpDialog>(container);
  const [query, setQuery] = useState("");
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
  const shown = views.filter((view) =>
    matchesSearch(query, view.connection.name, connectionDetail(view.connection).target),
  );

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
      <SettingsSection
        title={legacy ? "This desktop's connections" : "Device connections"}
        actions={
          <>
            <DevicePicker organizationId={organizationId} />
            <Button
              type="button"
              size="sm"
              disabled={!available || !list.data || views.length >= maxMcpConnections}
              onClick={() => open({ kind: "add" })}
            >
              <Plus /> Add connection
            </Button>
          </>
        }
      >
        {views.length > 0 && (
          <PageToolbar
            search={{
              label: "Search connections",
              placeholder: `Search ${views.length} connections`,
              value: query,
              onChange: setQuery,
              maxLength: 2147483647,
            }}
          />
        )}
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
          <SettingsList label={legacy ? "This desktop's connections" : "Device connections"}>
            {shown.length ? (
              shown.map((view) => {
                const { connection } = view;
                const detail = connectionDetail(connection);
                const status = connectionStatus(view);
                const logo = connection.catalogId ? logos?.[connection.catalogId] : undefined;
                return (
                  <CatalogRow
                    key={connection.id}
                    picture={
                      <ConnectionBadge
                        entry={mcpCatalogEntry(connection.catalogId)}
                        transport={connection.transport}
                        icon={view.icon ?? logo}
                      />
                    }
                    name={
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{connection.name}</span>
                        {status && (
                          <Tag tone={status.tone} size="sm">
                            {status.label}
                          </Tag>
                        )}
                      </span>
                    }
                    detail={
                      <>
                        This device · {detail.kind} ·{" "}
                        <code className="text-xs">{detail.target}</code>
                      </>
                    }
                    actions={
                      <>
                        {needsSignIn(view) && (
                          <Button
                            type="button"
                            size="sm"
                            aria-label={`Sign in to ${connection.name}`}
                            disabled={busy}
                            onClick={() => signInTo(connection.id, connection.name)}
                          >
                            Sign in
                          </Button>
                        )}
                        <DropdownMenu>
                          <MoreActionsTrigger
                            label={`Actions for ${connection.name}`}
                            disabled={busy}
                          />
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => open({ kind: "test", view })}>
                              <PlugZap /> Test connection
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => open({ kind: "edit", view })}>
                              <Pencil /> Edit
                            </DropdownMenuItem>
                            {usesOAuth(connection) && view.signIn === "signed-in" && (
                              <DropdownMenuItem
                                onSelect={() =>
                                  mutations.signOut.mutate(connection.id, {
                                    onSuccess: () =>
                                      toast.success(`Signed out of ${connection.name}.`),
                                    onError: (error) =>
                                      toast.error(
                                        mcpErrorMessage(error, "We couldn't sign out. Try again."),
                                      ),
                                  })
                                }
                              >
                                <LogOut /> Sign out
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => open({ kind: "delete", view })}
                            >
                              <Trash2 /> Delete from this desktop
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    }
                  />
                );
              })
            ) : (
              <li className="px-3 py-2.5 text-center text-sm text-muted-foreground">
                {query.trim() ? "No connections match." : "No connections on this desktop yet."}
              </li>
            )}
          </SettingsList>
        </DesktopResourceBoundary>
      </SettingsSection>
      {(dialog?.kind === "add" || dialog?.kind === "signIn") && (
        <Dialog {...modal.root}>
          <DialogContent size={dialog.kind === "add" ? "lg" : "default"} {...modal.content}>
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
                onCustom={() => {
                  mutations.save.reset();
                  open({ kind: "edit" });
                }}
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
