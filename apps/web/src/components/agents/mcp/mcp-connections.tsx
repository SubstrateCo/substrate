import {
  maxMcpConnections,
  mcpCatalogEntry,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { matchesSearch } from "../device/configuration-sections";
import { AddConnection } from "./add-connection-dialog";
import { ConnectionBadge } from "./connection-badge";
import { McpSignIn, McpTestDialog } from "./connection-dialogs";
import { McpConnectionEditor } from "./connection-editor";
import {
  connectionDetail,
  connectionStatus,
  mcpErrorMessage,
  needsSignIn,
  usesOAuth,
} from "./connection-labels";
import type { CredentialChallenge } from "./server-credentials";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageToolbar } from "@/components/layout/page-layout";
import { SettingsList, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import {
  mcpCatalogLogosOptions,
  mcpConnectionsOptions,
  useMcpConnectionMutations,
} from "@/queries/agents/mcp-connections";
import { Ellipsis, Laptop, LogOut, Pencil, PlugZap, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

type McpDialog =
  | { kind: "add" }
  | {
      kind: "edit";
      view?: McpConnectionView;
      challenge?: CredentialChallenge;
    }
  | { kind: "test"; view: McpConnectionView }
  | { kind: "signIn" }
  | { kind: "prompt"; id: string; name: string }
  | { kind: "delete"; view: McpConnectionView };

/** Manage device-local connections without assigning them to an agent. */
export function McpConnections() {
  const { userId, organizationId } = useWorkspaceScope();
  const controller = desktopMcpConnections(organizationId);
  const available = !!controller;
  const list = useQuery(mcpConnectionsOptions(userId, organizationId, controller));
  const logos = useQuery(mcpCatalogLogosOptions(userId, controller)).data;
  const mutations = useMcpConnectionMutations(userId, organizationId, controller);
  const container = useRef<HTMLDivElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<McpDialog>(container);
  const [signingIn, setSigningIn] = useState<{ id: string; name: string }>();
  const [query, setQuery] = useState("");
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
  const dismiss = () => {
    if (signingIn && mutations.signIn.isPending) mutations.cancelSignIn.mutate(signingIn.id);
    closeDialog();
  };
  const modal = modalDialogProps({
    pending: mutations.save.isPending,
    onClose: dismiss,
    onRestoreFocus: restoreFocus,
  });
  const signInTo = (view: McpConnectionView) => {
    open({ kind: "signIn" });
    startSignIn(view.connection.id, view.connection.name);
  };

  const shownViews = available ? list.data : undefined;
  const all = shownViews ?? [];
  const shown = all.filter((view) => {
    const detail = connectionDetail(view.connection);
    return matchesSearch(query, view.connection.name, detail.target);
  });
  const busy = mutations.remove.isPending || mutations.signOut.isPending;
  const row = (view: McpConnectionView) => {
    const { connection } = view;
    const detail = connectionDetail(connection);
    const status = connectionStatus(view);
    const signInNeeded = needsSignIn(view);
    // The catalog entry's logo, for a server that names no icon of its own.
    const logo = connection.catalogId ? logos?.[connection.catalogId] : undefined;
    const menuLabel = `Actions for ${connection.name}`;
    return (
      <li key={connection.id}>
        <Item wrap="small">
          <ItemMedia>
            <ConnectionBadge
              entry={mcpCatalogEntry(connection.catalogId)}
              transport={connection.transport}
              icon={view.icon ?? logo}
            />
          </ItemMedia>
          <div className="min-w-0 flex-1 basis-48 wrap-anywhere">
            <ItemContent>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <ItemTitle>{connection.name}</ItemTitle>
                {status && (
                  <Tag tone={status.tone} size="sm">
                    {status.label}
                  </Tag>
                )}
              </div>
              <ItemDescription>
                This desktop · {detail.kind} · <code className="text-xs">{detail.target}</code>
              </ItemDescription>
            </ItemContent>
          </div>
          <div className="ml-auto">
            <ItemActions>
              {signInNeeded && (
                <Button
                  type="button"
                  size="sm"
                  aria-label={`Sign in to ${connection.name}`}
                  disabled={busy}
                  onClick={() => signInTo(view)}
                >
                  Sign in
                </Button>
              )}
              <DropdownMenu>
                <ActionTooltip label={menuLabel}>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon-sm" disabled={busy} aria-label={menuLabel}>
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                </ActionTooltip>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => open({ kind: "test", view })}>
                    <PlugZap />
                    Test connection
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => open({ kind: "edit", view })}>
                    <Pencil />
                    Edit
                  </DropdownMenuItem>
                  {usesOAuth(connection) && view.signIn === "signed-in" && (
                    <DropdownMenuItem
                      onSelect={() =>
                        mutations.signOut.mutate(connection.id, {
                          onSuccess: () => toast.success(`Signed out of ${connection.name}.`),
                          onError: (error) =>
                            toast.error(mcpErrorMessage(error, "We couldn't sign out. Try again.")),
                        })
                      }
                    >
                      <LogOut />
                      Sign out
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => open({ kind: "delete", view })}
                  >
                    <Trash2 />
                    Delete from this desktop
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ItemActions>
          </div>
        </Item>
      </li>
    );
  };

  return (
    <div ref={container} tabIndex={-1}>
      <div className="grid min-w-0 gap-6">
        <SettingsSection
          title="This desktop's connections"
          description="Saved on this desktop. Only agents homed here can use them. Creating a connection does not attach it to an agent."
          actions={
            <Button
              type="button"
              size="sm"
              disabled={!available || !shownViews || all.length >= maxMcpConnections}
              onClick={() => open({ kind: "add" })}
            >
              <Plus />
              Add connection
            </Button>
          }
        >
          {all.length > 0 && (
            <PageToolbar
              search={{
                label: "Search connections",
                placeholder: `Search ${all.length} connections`,
                value: query,
                onChange: setQuery,
                maxLength: 2147483647,
              }}
            />
          )}
          {!available && (
            <ContentNotice
              variant="compact"
              icon={Laptop}
              title="Open the desktop app"
              description="Device-local connections are managed in the Substrate desktop app."
            />
          )}
          {available && list.error && !list.data && (
            <ErrorState
              variant="compact"
              title="Couldn't read this desktop's connections"
              onRetry={() => void list.refetch()}
            />
          )}
          {available && !list.error && list.isPending && (
            <p role="status" className="text-sm text-muted-foreground">
              Loading desktop connections…
            </p>
          )}
          {shownViews && (
            <SettingsList label="This desktop's connections">
              {shown.length ? (
                shown.map(row)
              ) : (
                <li className="px-3 py-2.5 text-center text-sm text-muted-foreground">
                  {query.trim() ? "No connections match." : "No connections on this desktop yet."}
                </li>
              )}
            </SettingsList>
          )}
        </SettingsSection>
      </div>
      {(dialog?.kind === "add" || dialog?.kind === "signIn") && (
        <Dialog {...modal.root}>
          <DialogContent size={dialog.kind === "add" ? "lg" : "default"} {...modal.content}>
            {signingIn ? (
              <McpSignIn
                name={signingIn.name}
                added={dialog.kind === "add"}
                pending={mutations.signIn.isPending}
                error={mutations.signIn.error}
                onRetry={() => startSignIn(signingIn.id, signingIn.name)}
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
                onSave={(input, name, signIn) =>
                  mutations.save.mutate(input, {
                    onSuccess: (saved) => {
                      if ("credentialsRequired" in saved) return;
                      if (signIn) return startSignIn(saved.id, name);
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
                  const { id, signInRequired } = saved;
                  if (
                    signInRequired ||
                    (usesOAuth(connection) && dialog.view?.signIn !== "signed-in")
                  ) {
                    mutations.save.reset();
                    open({ kind: "prompt", id, name: connection.name });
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
      {dialog?.kind === "prompt" && (
        <ConfirmDialog
          title={`Sign in to ${dialog.name}`}
          description="This server requires browser sign-in before your agent can use it."
          cancelLabel="Later"
          confirmLabel="Sign in"
          onConfirm={() => {
            open({ kind: "signIn" });
            startSignIn(dialog.id, dialog.name);
          }}
          onClose={closeDialog}
          onRestoreFocus={restoreFocus}
        />
      )}
      {dialog?.kind === "test" && (
        <McpTestDialog
          view={dialog.view}
          controller={controller}
          onSignIn={() => signInTo(dialog.view)}
          onEdit={() => open({ kind: "edit", view: dialog.view })}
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
