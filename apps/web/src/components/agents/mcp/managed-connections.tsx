import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { CatalogPicker } from "./catalog-picker";
import { useCatalogLogos } from "./connection-labels";
import { ManagedConnectionRow } from "./connection-row";
import { ConnectionsView } from "./connections-view";
import { ManagedMcpSetupDialog } from "./managed-mcp-setup-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  managedCatalogEntries,
  managedCatalogPreset,
  type ManagedMcpPreset,
} from "@/lib/agents/mcp/managed-presets";
import { resourceState } from "@/lib/resource-state";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
import { z } from "zod";

const rotateSecretSchema = z.object({ name: z.string().min(1, "Enter a secret.") });

type ManagedDialog =
  | { kind: "catalog" }
  | { kind: "setup"; preset?: ManagedMcpPreset; connectionId?: string; advanced?: boolean }
  | { kind: "remove" | "disconnect" | "rotate"; connection: ManagedConnection };

export function ManagedMcpConnections({
  tier,
  mobileActions,
}: {
  tier: "workspace" | "personal";
  mobileActions: HTMLDivElement | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const logos = useCatalogLogos();
  const list = useQuery(managedMcpOptions(userId, organizationId));
  const mutations = useManagedMcpMutations(userId, organizationId);
  const [dialog, setDialog] = useState<ManagedDialog>();
  const busy = Object.values(mutations).some((mutation) => mutation.isPending);
  const close = () => {
    setDialog(undefined);
    for (const mutation of Object.values(mutations)) mutation.reset();
  };
  const modal = modalDialogProps({ onClose: close });
  const accessError = mutations.remove.error ?? mutations.disconnect.error;
  const state = resourceState(list);
  const canCreate = !!state.data && (tier === "personal" || state.data.canPublish);

  return (
    <>
      <ResourceBoundary
        state={state}
        name="connections"
        variant="compact"
        onRetry={() => void list.refetch()}
      >
        {({ connections }) => (
          <ConnectionsView
            scope={tier}
            mobileActions={mobileActions}
            items={connections.filter((connection) => connection.tier === tier)}
            searchFields={(connection) => [
              connection.name,
              connection.endpoint,
              connection.googleAccount?.alias ?? "",
              connection.googleAccount?.email ?? "",
            ]}
            canCreate={canCreate}
            onCustom={() => setDialog({ kind: "setup" })}
            onBrowse={() => setDialog({ kind: "catalog" })}
            renderRow={(connection) => (
              <ManagedConnectionRow
                key={connection.id}
                connection={connection}
                logos={logos}
                busy={busy}
                openSetup={() => setDialog({ kind: "setup", connectionId: connection.id })}
                openAdvanced={() =>
                  setDialog({ kind: "setup", connectionId: connection.id, advanced: true })
                }
                addAccount={
                  canCreate
                    ? () => {
                        const entry = managedCatalogEntries.find(
                          (item) => item.url === connection.endpoint,
                        );
                        if (entry)
                          setDialog({ kind: "setup", preset: managedCatalogPreset(entry) });
                      }
                    : undefined
                }
                onAction={(kind) => setDialog({ kind, connection })}
              />
            )}
          />
        )}
      </ResourceBoundary>
      {dialog?.kind === "setup" && (
        <ManagedMcpSetupDialog
          tier={tier}
          preset={dialog.preset}
          connectionId={dialog.connectionId}
          advanced={dialog.advanced}
          onClose={close}
        />
      )}
      {dialog?.kind === "catalog" && canCreate && (
        <Dialog {...modal.root}>
          <DialogContent {...modal.content}>
            <CatalogPicker
              scope={tier}
              logos={logos}
              onSelect={(entry) =>
                setDialog({ kind: "setup", preset: managedCatalogPreset(entry) })
              }
            />
          </DialogContent>
        </Dialog>
      )}
      {(dialog?.kind === "remove" || dialog?.kind === "disconnect") && (
        <ConfirmDialog
          title={
            dialog.kind === "remove"
              ? `Delete ${dialog.connection.name}?`
              : `Disconnect ${dialog.connection.googleAccount?.email ?? dialog.connection.name}?`
          }
          description={
            dialog.kind === "remove"
              ? `${dialog.connection.googleAccount?.email ? `${dialog.connection.googleAccount.email} · ` : ""}All attached agents will lose access.`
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
