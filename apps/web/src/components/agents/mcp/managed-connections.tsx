import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { TextField } from "./form-fields";
import { ManagedCatalogDialog } from "./managed-catalog-dialog";
import { ManagedConnectionEditor } from "./managed-connection-editor";
import { ManagedConnectionRow } from "./managed-connection-row";
import { ManagedToolsDialog } from "./managed-tools-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsList, SettingsSection } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
import { Globe, Plus } from "lucide-react";
import { toast } from "sonner";

type Dialog =
  | { kind: "catalog" }
  | { kind: "create"; preset?: ManagedMcpPreset }
  | { kind: "remove" | "disconnect" | "rotate"; connection: ManagedConnection }
  | { kind: "connect"; name: string; url: string }
  | {
      kind: "probe";
      connection: ManagedConnection;
      tools: string[];
      revision: number;
      hasAssignedAgents: boolean;
    };

export function ManagedMcpConnections({
  tier,
  agentId,
}: {
  tier: "workspace" | "personal";
  agentId: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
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
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "create" })}>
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
                agentId={agentId}
                busy={busy}
                onAssign={(enabled) =>
                  mutations.assign.mutate(
                    { connectionId: connection.id, agentId, enabled },
                    { onError },
                  )
                }
                onConnect={() =>
                  mutations.connect.mutate(connection.id, {
                    onError,
                    onSuccess: ({ url }) =>
                      setDialog({ kind: "connect", name: connection.name, url }),
                  })
                }
                onProbe={() =>
                  mutations.probe.mutate(connection.id, {
                    onError,
                    onSuccess: (result) => setDialog({ kind: "probe", connection, ...result }),
                  })
                }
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
      {dialog?.kind === "create" && (
        <ManagedConnectionEditor
          tier={tier}
          preset={dialog.preset}
          pending={mutations.create.isPending}
          error={mutations.create.error}
          onClose={close}
          onSave={(input) => mutations.create.mutate(input, { onSuccess: close })}
        />
      )}
      {dialog?.kind === "catalog" && canCreate && (
        <ManagedCatalogDialog
          tier={tier}
          onClose={close}
          onSelect={(preset) => setDialog({ kind: "create", preset })}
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
      {dialog?.kind === "connect" && (
        <ConfirmDialog
          title={`Sign in to ${dialog.name}`}
          description={<TextLink href={dialog.url}>Continue in your browser</TextLink>}
          confirmLabel="Check sign-in"
          cancelLabel="Close"
          onClose={close}
          onConfirm={() => {
            void list.refetch();
            close();
          }}
        />
      )}
      {dialog?.kind === "probe" && (
        <ManagedToolsDialog
          connection={dialog.connection}
          tools={dialog.tools}
          revision={dialog.revision}
          hasAssignedAgents={dialog.hasAssignedAgents}
          pending={mutations.tools.isPending}
          error={mutations.tools.error}
          onClose={close}
          onSave={(input) =>
            mutations.tools.mutate(
              { connectionId: dialog.connection.id, ...input },
              { onSuccess: close },
            )
          }
        />
      )}
    </div>
  );
}
