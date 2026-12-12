import {
  maxHarnessMcpServers,
  maxMcpConnections,
  mcpCatalogEntry,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import {
  BuiltInGroup,
  CatalogRow,
  ConfigurationSearch,
  ConfigurationStatus,
} from "../device/configuration-page";
import { configurationSections, matchesSearch } from "../device/configuration-sections";
import { AddConnection } from "./add-connection-dialog";
import { ConnectionBadge } from "./connection-badge";
import { McpSignIn, McpTestDialog } from "./connection-dialogs";
import { McpConnectionEditor } from "./connection-editor";
import {
  agentLimitReached,
  connectionDetail,
  connectionStatus,
  mcpErrorMessage,
  needsSignIn,
  usesOAuth,
} from "./connection-labels";
import type { CredentialChallenge } from "./server-credentials";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SettingsList, SettingsNote, SettingsSection } from "@/components/layout/settings-section";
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
import {
  mcpCatalogLogosOptions,
  mcpConnectionsController,
  mcpConnectionsOptions,
  useMcpConnectionMutations,
} from "@/queries/agents/mcp-connections";
import {
  Blocks,
  Ellipsis,
  Info,
  LogIn,
  LogOut,
  Pencil,
  PlugZap,
  Plus,
  Trash2,
  Unplug,
} from "lucide-react";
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

/** The agent's MCP page: the desktop's connections, which this agent uses, and their dialogs. */
export function McpConnections({
  agentId,
  homeDevice,
}: {
  agentId: string;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const controller = mcpConnectionsController(organizationId, !!homeDevice?.current);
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
  const setAgent = (view: McpConnectionView, enabled: boolean) => {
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
  const signInTo = (view: McpConnectionView) => {
    open({ kind: "signIn" });
    startSignIn(view.connection.id, view.connection.name);
  };

  const shownViews = available ? list.data : undefined;
  const all = shownViews ?? [];
  const full = agentLimitReached(all, agentId);
  const shown = all.filter((view) => {
    const detail = connectionDetail(view.connection);
    return matchesSearch(query, view.connection.name, detail.target);
  });
  const used = shown.filter((view) => view.agentIds.includes(agentId));
  const others = shown.filter((view) => !view.agentIds.includes(agentId));
  const hasOthers = all.some((view) => !view.agentIds.includes(agentId));
  const copy = configurationSections.mcps;
  const busy =
    mutations.setAgent.isPending || mutations.remove.isPending || mutations.signOut.isPending;
  const row = (view: McpConnectionView, isUsed: boolean) => {
    const { connection } = view;
    const detail = connectionDetail(connection);
    const status = connectionStatus(view);
    const signInNeeded = needsSignIn(view);
    // The catalog entry's logo, for a server that names no icon of its own.
    const logo = connection.catalogId ? logos?.[connection.catalogId] : undefined;
    const menuLabel = `Actions for ${connection.name}`;
    return (
      <li key={connection.id}>
        <Item className="flex-nowrap max-sm:flex-wrap">
          <ItemMedia>
            <ConnectionBadge
              entry={mcpCatalogEntry(connection.catalogId)}
              transport={connection.transport}
              icon={view.icon ?? logo}
            />
          </ItemMedia>
          <ItemContent className="min-w-0 basis-48">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <ItemTitle className="max-w-full wrap-anywhere">{connection.name}</ItemTitle>
              {status && (
                <Tag tone={status.tone} size="sm">
                  {status.label}
                </Tag>
              )}
            </div>
            <ItemDescription className="wrap-anywhere">
              {detail.kind} · <code className="text-xs">{detail.target}</code>
            </ItemDescription>
          </ItemContent>
          <ItemActions className="ml-auto">
            {isUsed && signInNeeded && (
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
            {!isUsed && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Use ${connection.name}`}
                disabled={busy || full}
                onClick={() => setAgent(view, true)}
              >
                Use
              </Button>
            )}
            <DropdownMenu>
              <ActionTooltip label={menuLabel}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={menuLabel}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
              </ActionTooltip>
              <DropdownMenuContent align="end">
                {!isUsed && signInNeeded && (
                  <DropdownMenuItem onSelect={() => signInTo(view)}>
                    <LogIn />
                    Sign in
                  </DropdownMenuItem>
                )}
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
                {isUsed && (
                  <DropdownMenuItem onSelect={() => setAgent(view, false)}>
                    <Unplug />
                    Stop using with this agent
                  </DropdownMenuItem>
                )}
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
        </Item>
      </li>
    );
  };

  return (
    <div ref={container} tabIndex={-1}>
      <div className="grid min-w-0 gap-6">
        <SettingsSection
          title={copy.listTitle}
          description={copy.description}
          actions={
            <Button
              type="button"
              size="sm"
              disabled={!available || !shownViews || full || all.length >= maxMcpConnections}
              onClick={() => open({ kind: "add" })}
            >
              <Plus />
              Add connection
            </Button>
          }
        >
          {all.length > 0 && (
            <ConfigurationSearch
              label="connections"
              count={all.length}
              value={query}
              onChange={setQuery}
            />
          )}
          <ConfigurationStatus
            available={available}
            homeDeviceName={homeDevice?.name}
            section="mcps"
            query={list}
          />
          {shownViews && (
            <SettingsList label={copy.listTitle}>
              {used.length ? (
                used.map((view) => row(view, true))
              ) : (
                <li className="px-3 py-2.5 text-center text-sm text-muted-foreground">
                  {query.trim() ? "No connections match." : "This agent uses no connections yet."}
                </li>
              )}
            </SettingsList>
          )}
        </SettingsSection>
        {shownViews && hasOthers && (
          <SettingsList
            title="Other connections on this desktop"
            description="Other agents use these. Use one here without setting it up again."
          >
            {others.length ? (
              others.map((view) => row(view, false))
            ) : (
              <li className="px-3 py-2.5 text-center text-sm text-muted-foreground">
                No connections match.
              </li>
            )}
          </SettingsList>
        )}
        {full && (
          <SettingsNote icon={<Info />}>
            This agent uses {maxHarnessMcpServers} connections, the most it can use. Stop using one
            to add another.
          </SettingsNote>
        )}
        <BuiltInGroup
          title="Built-in server"
          description="Substrate connects every session to your workspace. It can't be removed."
          count={1}
          noun="server"
        >
          <SettingsList label="Built-in server">
            <CatalogRow
              name="substrate"
              detail="Your Substrate workspace"
              picture={<Blocks aria-hidden="true" className="text-muted-foreground" />}
            />
          </SettingsList>
        </BuiltInGroup>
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
                  mutations.save.mutate(
                    { ...input, agentId },
                    {
                      onSuccess: (saved) => {
                        if ("credentialsRequired" in saved) return;
                        if (signIn) return startSignIn(saved.id, name);
                        toast.success(`${name} added.`);
                        closeDialog();
                      },
                    },
                  )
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
                : { connection: { ...connection, id: undefined }, secrets, agentId, discoverAuth },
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
