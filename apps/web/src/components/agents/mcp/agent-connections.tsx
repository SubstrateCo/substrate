import {
  maxHarnessMcpServers,
  mcpCatalogEntry,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { CatalogRow } from "../catalog/catalog-row";
import { ConfigurationStatus } from "../device/configuration-page";
import { ConnectionBadge } from "./connection-badge";
import { McpSignIn } from "./connection-dialogs";
import {
  agentLimitReached,
  connectionDetail,
  connectionStatus,
  managedConnectionStatus,
  mcpErrorMessage,
  needsSignIn,
} from "./connection-labels";
import { ManagedMcpSetupDialog } from "./managed-mcp-setup-dialog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsList, SettingsNote } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { managedCatalogEntries } from "@/lib/agents/mcp/managed-presets";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
import {
  mcpCatalogLogosOptions,
  mcpConnectionsController,
  mcpConnectionsOptions,
  useMcpConnectionMutations,
} from "@/queries/agents/mcp-connections";
import { Info } from "lucide-react";
import { toast } from "sonner";

type Connection =
  | { kind: "managed"; view: ManagedConnection }
  | { kind: "desktop"; view: McpConnectionView };

export function AgentConnections({
  agentId,
  homeDevice,
}: {
  agentId: string;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const controller = mcpConnectionsController(organizationId, !!homeDevice?.current);
  const managed = useQuery(managedMcpOptions(userId, organizationId));
  const desktop = useQuery(mcpConnectionsOptions(userId, organizationId, controller));
  const logos = useQuery(
    mcpCatalogLogosOptions(userId, desktopMcpConnections(organizationId)),
  ).data;
  const remoteMutations = useManagedMcpMutations(userId, organizationId);
  const localMutations = useMcpConnectionMutations(userId, organizationId, controller);
  const [signIn, setSignIn] = useState<Connection>();
  const connections: Connection[] = [
    ...(managed.data?.connections ?? []).map((view): Connection => ({ kind: "managed", view })),
    ...(controller ? (desktop.data ?? []) : []).map((view): Connection => ({
      kind: "desktop",
      view,
    })),
  ];
  const attached = (connection: Connection) => connection.view.agentIds.includes(agentId);
  const full = agentLimitReached(controller ? (desktop.data ?? []) : [], agentId);
  const busy = remoteMutations.assign.isPending || localMutations.setAgent.isPending;
  const onError = (error: Error) =>
    toast.error(actionErrorMessage(error, "Couldn't change this connection. Try again."));
  const closeSignIn = () => {
    if (signIn?.kind === "desktop" && localMutations.signIn.isPending)
      localMutations.cancelSignIn.mutate(signIn.view.connection.id);
    setSignIn(undefined);
    localMutations.signIn.reset();
  };
  const startLocalSignIn = (view: McpConnectionView) =>
    localMutations.signIn.mutate(view.connection.id, {
      onSuccess: () => {
        toast.success(`Signed in to ${view.connection.name}.`);
        setSignIn(undefined);
      },
    });
  const row = (item: Connection) => {
    const enabled = attached(item);
    if (item.kind === "managed") {
      const connection = item.view;
      const entry = managedCatalogEntries.find((preset) => preset.url === connection.endpoint);
      return (
        <CatalogRow
          key={`managed:${connection.id}`}
          picture={
            <ConnectionBadge entry={entry} transport="http" icon={entry && logos?.[entry.id]} />
          }
          name={connection.name}
          detail={
            <>
              {connection.tier === "personal" ? "Personal" : "Workspace"} ·{" "}
              {managedConnectionStatus(connection)}
            </>
          }
          actions={
            <>
              {connection.auth === "oauth" && !connection.connected && (
                <Button
                  size="sm"
                  disabled={busy}
                  aria-label={`Sign in to ${connection.name}`}
                  onClick={() => setSignIn(item)}
                >
                  Sign in
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                aria-label={`${enabled ? "Detach" : "Attach"} ${connection.name}`}
                disabled={busy || (!enabled && (!connection.connected || !connection.tools.length))}
                onClick={() =>
                  remoteMutations.assign.mutate(
                    { connectionId: connection.id, agentId, enabled: !enabled },
                    { onError },
                  )
                }
              >
                {enabled ? "Detach" : "Attach"}
              </Button>
            </>
          }
        />
      );
    }
    const view = item.view;
    const connection = view.connection;
    const detail = connectionDetail(connection);
    const status = connectionStatus(view);
    return (
      <CatalogRow
        key={`desktop:${connection.id}`}
        picture={
          <ConnectionBadge
            entry={mcpCatalogEntry(connection.catalogId)}
            transport={connection.transport}
            icon={view.icon ?? (connection.catalogId ? logos?.[connection.catalogId] : undefined)}
          />
        }
        name={connection.name}
        detail={
          <>
            This desktop · {status?.label ?? detail.kind} · {detail.target}
          </>
        }
        actions={
          <>
            {needsSignIn(view) && (
              <Button
                size="sm"
                disabled={busy}
                aria-label={`Sign in to ${connection.name}`}
                onClick={() => {
                  setSignIn(item);
                  startLocalSignIn(view);
                }}
              >
                Sign in
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              aria-label={`${enabled ? "Detach" : "Attach"} ${connection.name}`}
              disabled={busy || (!enabled && full)}
              onClick={() =>
                localMutations.setAgent.mutate(
                  { connectionId: connection.id, agentId, enabled: !enabled },
                  { onError },
                )
              }
            >
              {enabled ? "Detach" : "Attach"}
            </Button>
          </>
        }
      />
    );
  };
  const modal = modalDialogProps({ pending: false, onClose: closeSignIn });
  const used = connections.filter(attached);
  const available = connections.filter((item) => !attached(item));
  return (
    <div className="grid min-w-0 gap-6">
      {managed.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading remote connections…
        </p>
      )}
      {managed.error && !managed.data && (
        <ErrorState
          variant="compact"
          title="Couldn't read remote connections"
          onRetry={() => void managed.refetch()}
        />
      )}
      <SettingsList title="Attached">
        {used.length ? (
          used.map(row)
        ) : (
          <li className="px-3 py-2.5 text-sm text-muted-foreground">No connections attached.</li>
        )}
      </SettingsList>
      <SettingsList title="Available">
        {available.length ? (
          available.map(row)
        ) : (
          <li className="px-3 py-2.5 text-sm text-muted-foreground">
            No other connections available.
          </li>
        )}
      </SettingsList>
      <ConfigurationStatus
        available={!!controller}
        homeDeviceName={homeDevice?.name}
        section="mcps"
        query={desktop}
      />
      {full && (
        <SettingsNote icon={<Info />}>
          This agent uses {maxHarnessMcpServers} desktop connections, the most it can use. Detach
          one to attach another.
        </SettingsNote>
      )}
      {signIn?.kind === "managed" && (
        <ManagedMcpSetupDialog
          tier={signIn.view.tier}
          connectionId={signIn.view.id}
          signInOnly
          onClose={closeSignIn}
        />
      )}
      {signIn?.kind === "desktop" && (
        <Dialog {...modal.root}>
          <DialogContent {...modal.content}>
            <McpSignIn
              name={signIn.view.connection.name}
              added={false}
              pending={localMutations.signIn.isPending}
              error={
                localMutations.signIn.error &&
                new Error(
                  mcpErrorMessage(localMutations.signIn.error, "Couldn't sign in. Try again."),
                )
              }
              onRetry={() => startLocalSignIn(signIn.view)}
              onClose={closeSignIn}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
