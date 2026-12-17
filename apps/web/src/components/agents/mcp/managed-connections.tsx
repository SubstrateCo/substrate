import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { TextField } from "./form-fields";
import { ManagedCatalogDialog } from "./managed-catalog-dialog";
import { ManagedConnectionRow } from "./managed-connection-row";
import { ManagedMcpSetupDialog } from "./managed-mcp-setup-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsList, SettingsSection } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
import { mcpCatalogLogosOptions } from "@/queries/agents/mcp-connections";
import { Globe, Plus } from "lucide-react";
import { toast } from "sonner";

type Dialog =
  | { kind: "catalog" }
  | { kind: "setup"; preset?: ManagedMcpPreset; connectionId?: string }
  | { kind: "remove" | "disconnect" | "rotate"; connection: ManagedConnection };

export function ManagedMcpConnections({
  tier,
  agentId,
}: {
  tier: "workspace" | "personal";
  agentId: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const logos = useQuery(
    mcpCatalogLogosOptions(userId, desktopMcpConnections(organizationId)),
  ).data;
  const list = useQuery(managedMcpOptions(userId, organizationId));
  const mutations = useManagedMcpMutations(userId, organizationId);
  const [dialog, setDialog] = useState<Dialog>();
  const [secret, setSecret] = useState("");
  const connections = list.data?.connections.filter((connection) => connection.tier === tier) ?? [];
  const canCreate = !!list.data && (tier === "personal" || list.data.canPublish);
  const busy = Object.values(mutations).some((mutation) => mutation.isPending);
  const close = () => {
    setDialog(undefined);
    setSecret("");
    mutations.create.reset();
    mutations.remove.reset();
    mutations.disconnect.reset();
    mutations.rotate.reset();
    mutations.tools.reset();
  };
  const onError = (error: Error) =>
    toast.error(actionErrorMessage(error, "Couldn't change this connection. Try again."));
  const failed = !!list.error && !list.data;
  const accessError = mutations.remove.error ?? mutations.disconnect.error;

  return (
    <div className="grid min-w-0 gap-6">
      <SettingsSection
        title="Configured connections"
        actions={
          canCreate && (
            <>
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "setup" })}>
                Add custom
              </Button>
              <Button size="sm" onClick={() => setDialog({ kind: "catalog" })}>
                <Plus />
                Browse catalog
              </Button>
            </>
          )
        }
      >
        {list.isPending && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading remote connections…
          </p>
        )}
        {!list.isPending && failed && (
          <ErrorState
            variant="compact"
            title="Couldn't read remote connections"
            onRetry={() => void list.refetch()}
          />
        )}
        {!list.isPending && !failed && connections.length > 0 && (
          <SettingsList label="Configured connections">
            {connections.map((connection) => (
              <ManagedConnectionRow
                key={connection.id}
                connection={connection}
                logos={logos}
                agentId={agentId}
                busy={busy}
                onAssign={(enabled) =>
                  mutations.assign.mutate(
                    { connectionId: connection.id, agentId, enabled },
                    { onError },
                  )
                }
                onConnect={() => setDialog({ kind: "setup", connectionId: connection.id })}
                onProbe={() => setDialog({ kind: "setup", connectionId: connection.id })}
                onRemove={() => setDialog({ kind: "remove", connection })}
                onDisconnect={() => setDialog({ kind: "disconnect", connection })}
                onRotate={() => {
                  setSecret("");
                  setDialog({ kind: "rotate", connection });
                }}
              />
            ))}
          </SettingsList>
        )}
        {!list.isPending && !failed && connections.length === 0 && (
          <ContentNotice variant="compact" icon={Globe} title="No configured connections" />
        )}
      </SettingsSection>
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
        <FormDialog
          title="Rotate credential"
          saveLabel="Rotate credential"
          description={dialog.connection.name}
          pending={mutations.rotate.isPending}
          error={mutations.rotate.error}
          disabled={!secret}
          onClose={close}
          onSubmit={() =>
            mutations.rotate.mutate({ id: dialog.connection.id, secret }, { onSuccess: close })
          }
        >
          <TextField
            id="managed-replacement-secret"
            label="Secret"
            type="password"
            value={secret}
            onChange={setSecret}
          />
        </FormDialog>
      )}
    </div>
  );
}
