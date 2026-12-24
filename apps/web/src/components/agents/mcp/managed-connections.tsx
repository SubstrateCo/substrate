import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { createPortal } from "react-dom";

import { CatalogRow } from "../catalog/catalog-row";
import { ConnectionBadge } from "./connection-badge";
import { managedConnectionStatus, useCatalogLogos } from "./connection-labels";
import { ManagedMcpSetupDialog } from "./managed-mcp-setup-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { PageSection, PageToolbar } from "@/components/layout/page-layout";
import { SettingsList } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import {
  managedCatalogEntries,
  managedCatalogPreset,
  type ManagedMcpPreset,
} from "@/lib/agents/mcp/managed-presets";
import { resourceState } from "@/lib/resource-state";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
import { ChevronRight, KeyRound, LogOut, Plus, Store, Trash2 } from "lucide-react";
import { z } from "zod";

const rotateSecretSchema = z.object({ name: z.string().min(1, "Enter a secret.") });

type ManagedDialog =
  | { kind: "catalog" }
  | { kind: "setup"; preset?: ManagedMcpPreset; connectionId?: string }
  | { kind: "remove" | "disconnect" | "rotate"; connection: ManagedConnection };

function ManagedCatalogDialog({
  tier,
  logos,
  onSelect,
  onClose,
}: {
  tier: "workspace" | "personal";
  logos?: Readonly<Record<string, string>>;
  onSelect: (preset: ManagedMcpPreset) => void;
  onClose: () => void;
}) {
  const modal = modalDialogProps({ onClose });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>Add a {tier} connection</DialogTitle>
          <DialogDescription>
            {tier === "workspace"
              ? "Members can choose this connection for their agents."
              : "Only your agents in this workspace can use this connection."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul aria-label="Supported connections" className="divide-y">
            {managedCatalogEntries.map((entry) => (
              <li key={entry.id} className="grid py-1">
                <Pressable variant="segment" onClick={() => onSelect(managedCatalogPreset(entry))}>
                  <span className="flex items-center gap-3 p-2 text-left">
                    <ConnectionBadge entry={entry} transport="http" icon={logos?.[entry.id]} />
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="text-sm font-medium">{entry.name}</span>
                      <span className="text-xs text-muted-foreground">{entry.description}</span>
                    </span>
                    <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                  </span>
                </Pressable>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function ManagedMcpConnections({
  tier,
  mobileActions,
}: {
  tier: "workspace" | "personal";
  mobileActions?: HTMLDivElement | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const logos = useCatalogLogos();
  const list = useQuery(managedMcpOptions(userId, organizationId));
  const mutations = useManagedMcpMutations(userId, organizationId);
  const [dialog, setDialog] = useState<ManagedDialog>();
  const canCreate = !!list.data && (tier === "personal" || list.data.canPublish);
  const busy = Object.values(mutations).some((mutation) => mutation.isPending);
  const close = () => {
    setDialog(undefined);
    for (const mutation of Object.values(mutations)) mutation.reset();
  };
  const accessError = mutations.remove.error ?? mutations.disconnect.error;
  const connections = list.data?.connections.filter((connection) => connection.tier === tier);
  const actions =
    canCreate &&
    (desktop ? (
      <>
        <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "setup" })}>
          Add custom
        </Button>
        <Button size="sm" onClick={() => setDialog({ kind: "catalog" })}>
          <Plus />
          Browse catalog
        </Button>
      </>
    ) : (
      <>
        <IconAction label="Add custom" onClick={() => setDialog({ kind: "setup" })}>
          <Plus aria-hidden="true" />
        </IconAction>
        <IconAction label="Browse catalog" onClick={() => setDialog({ kind: "catalog" })}>
          <Store aria-hidden="true" />
        </IconAction>
      </>
    ));

  return (
    <>
      {!desktop && mobileActions && createPortal(actions, mobileActions)}
      <PageSection>
        <PageToolbar actions={desktop || !mobileActions ? actions : undefined}>
          <p className="min-w-40 flex-1 text-sm text-muted-foreground">
            {tier === "personal"
              ? "Only your agents can use these connections."
              : "Workspace members can use these connections with their agents."}
          </p>
        </PageToolbar>
        <ResourceBoundary
          state={resourceState(list)}
          name="remote connections"
          variant="compact"
          onRetry={() => void list.refetch()}
        >
          {() =>
            connections?.length ? (
              <SettingsList label="Configured connections">
                {connections.map((connection) => {
                  const entry = managedCatalogEntries.find(
                    (item) => item.url === connection.endpoint,
                  );
                  const canDisconnect = connection.auth === "oauth" && connection.connected;
                  const openSetup = () => setDialog({ kind: "setup", connectionId: connection.id });
                  return (
                    <CatalogRow
                      key={connection.id}
                      picture={
                        <ConnectionBadge
                          entry={entry}
                          transport="http"
                          icon={entry && logos?.[entry.id]}
                        />
                      }
                      name={connection.name}
                      detail={
                        <>
                          {!entry && <>{connection.endpoint} · </>}
                          <span title={connection.tools.join("\n")}>
                            {managedConnectionStatus(connection)}
                          </span>
                        </>
                      }
                      actions={
                        <>
                          {connection.auth === "oauth" && !connection.connected && (
                            <Button
                              size="sm"
                              disabled={busy}
                              aria-label={`Sign in to ${connection.name}`}
                              onClick={openSetup}
                            >
                              Sign in
                            </Button>
                          )}
                          {connection.canManage && connection.connected && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              aria-label={`Tools for ${connection.name}`}
                              onClick={openSetup}
                            >
                              {connection.tools.length ? "Tools" : "Choose tools"}
                            </Button>
                          )}
                          {(connection.canManage || canDisconnect) && (
                            <RowActions label={`Actions for ${connection.name}`}>
                              {canDisconnect && (
                                <RowAction
                                  label={`Disconnect my account from ${connection.name}`}
                                  disabled={busy}
                                  onClick={() => setDialog({ kind: "disconnect", connection })}
                                >
                                  <LogOut />
                                </RowAction>
                              )}
                              {connection.canManage && connection.auth !== "none" && (
                                <RowAction
                                  label={`Rotate credential for ${connection.name}`}
                                  disabled={busy}
                                  onClick={() => setDialog({ kind: "rotate", connection })}
                                >
                                  <KeyRound />
                                </RowAction>
                              )}
                              {connection.canManage && (
                                <RowAction
                                  destructive
                                  label={`Delete ${connection.name}`}
                                  disabled={busy}
                                  onClick={() => setDialog({ kind: "remove", connection })}
                                >
                                  <Trash2 />
                                </RowAction>
                              )}
                            </RowActions>
                          )}
                        </>
                      }
                    />
                  );
                })}
              </SettingsList>
            ) : null
          }
        </ResourceBoundary>
      </PageSection>
      {connections?.length === 0 && (
        <div className="mt-auto pt-4">
          <ContentNotice variant="inline" title="No configured connections" />
        </div>
      )}
      {dialog?.kind === "setup" && (
        <ManagedMcpSetupDialog
          tier={tier}
          preset={dialog.preset}
          connectionId={dialog.connectionId}
          onClose={close}
        />
      )}
      {dialog?.kind === "catalog" && canCreate && (
        <ManagedCatalogDialog
          tier={tier}
          logos={logos}
          onClose={close}
          onSelect={(preset) => setDialog({ kind: "setup", preset })}
        />
      )}
      {(dialog?.kind === "remove" || dialog?.kind === "disconnect") && (
        <ConfirmDialog
          title={
            dialog.kind === "remove"
              ? `Delete ${dialog.connection.name}?`
              : `Disconnect ${dialog.connection.name}?`
          }
          description={
            dialog.kind === "remove"
              ? "All attached agents will lose access."
              : "Only your account will be disconnected."
          }
          confirmLabel={dialog.kind === "remove" ? "Delete connection" : "Disconnect my account"}
          destructive
          pending={mutations.remove.isPending || mutations.disconnect.isPending}
          error={
            accessError
              ? actionErrorMessage(accessError, "Couldn't remove access. Try again.")
              : undefined
          }
          onClose={close}
          onConfirm={() =>
            (dialog.kind === "remove" ? mutations.remove : mutations.disconnect).mutate(
              dialog.connection.id,
              { onSuccess: close },
            )
          }
        />
      )}
      {dialog?.kind === "rotate" && (
        <NameDialog
          title="Rotate credential"
          saveLabel="Rotate credential"
          description={dialog.connection.name}
          field={{
            id: "managed-replacement-secret",
            label: "Secret",
            type: "password",
            autoComplete: "new-password",
            autoFocus: true,
          }}
          schema={rotateSecretSchema}
          requireName
          pending={mutations.rotate.isPending}
          error={mutations.rotate.error}
          onClose={close}
          onSave={(secret) =>
            mutations.rotate.mutate({ id: dialog.connection.id, secret }, { onSuccess: close })
          }
        />
      )}
    </>
  );
}
