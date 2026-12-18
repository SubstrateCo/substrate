import {
  maxHarnessMcpServers,
  mcpCatalogEntry,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { ConnectionBadge } from "./connection-badge";
import { McpSignInDialog } from "./connection-dialogs";
import {
  agentLimitReached,
  connectionDetail,
  connectionStatus,
  managedConnectionStatus,
  mcpErrorMessage,
  needsSignIn,
  useCatalogLogos,
  useDesktopSignIn,
} from "./connection-labels";
import { ManagedMcpSetupDialog } from "./managed-mcp-setup-dialog";
import { CatalogRow } from "@/components/agents/catalog/catalog-row";
import { ConfigurationStatus } from "@/components/agents/device/configuration-page";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { SettingsList, SettingsNote } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { managedCatalogEntries } from "@/lib/agents/mcp/managed-presets";
import { resourceState } from "@/lib/resource-state";
import { managedMcpOptions, useManagedMcpMutations } from "@/queries/agents/managed-mcp";
import {
  mcpConnectionsController,
  mcpConnectionsOptions,
  useMcpConnectionMutations,
} from "@/queries/agents/mcp-connections";
import { Info } from "lucide-react";
import { toast } from "sonner";

type RowItem = {
  key: string;
  name: string;
  attached: boolean;
  picture: ReactNode;
  detail: ReactNode;
  attachDisabled: boolean;
  onToggle: () => void;
  onSignIn?: () => void;
};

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
  const logos = useCatalogLogos();
  const remote = useManagedMcpMutations(userId, organizationId);
  const local = useMcpConnectionMutations(userId, organizationId, controller);
  const [managedSignIn, setManagedSignIn] = useState<ManagedConnection>();
  const desktopSignIn = useDesktopSignIn(local, () => {});

  const desktopViews = controller ? (desktop.data ?? []) : [];
  const full = agentLimitReached(desktopViews, agentId);
  const busy = remote.assign.isPending || local.setAgent.isPending;
  const onError = (error: Error) =>
    toast.error(actionErrorMessage(error, "Couldn't change this connection. Try again."));

  const rows: RowItem[] = [
    ...(managed.data?.connections ?? []).map((connection): RowItem => {
      const enabled = connection.agentIds.includes(agentId);
      const entry = managedCatalogEntries.find((preset) => preset.url === connection.endpoint);
      return {
        key: `managed:${connection.id}`,
        name: connection.name,
        attached: enabled,
        picture: (
          <ConnectionBadge entry={entry} transport="http" icon={entry && logos?.[entry.id]} />
        ),
        detail: `${connection.tier === "personal" ? "Personal" : "Workspace"} · ${managedConnectionStatus(connection)}`,
        attachDisabled: !connection.connected || !connection.tools.length,
        onToggle: () =>
          remote.assign.mutate(
            { connectionId: connection.id, agentId, enabled: !enabled },
            { onError },
          ),
        onSignIn:
          connection.auth === "oauth" && !connection.connected
            ? () => setManagedSignIn(connection)
            : undefined,
      };
    }),
    ...desktopViews.map((view: McpConnectionView): RowItem => {
      const { connection } = view;
      const enabled = view.agentIds.includes(agentId);
      const detail = connectionDetail(connection);
      const status = connectionStatus(view);
      return {
        key: `desktop:${connection.id}`,
        name: connection.name,
        attached: enabled,
        picture: (
          <ConnectionBadge
            entry={mcpCatalogEntry(connection.catalogId)}
            transport={connection.transport}
            icon={view.icon ?? (connection.catalogId ? logos?.[connection.catalogId] : undefined)}
          />
        ),
        detail: `This desktop · ${status?.label ?? detail.kind} · ${detail.target}`,
        attachDisabled: full,
        onToggle: () =>
          local.setAgent.mutate(
            { connectionId: connection.id, agentId, enabled: !enabled },
            { onError },
          ),
        onSignIn: needsSignIn(view)
          ? () => desktopSignIn.start(connection.id, connection.name)
          : undefined,
      };
    }),
  ];

  const renderGroup = (title: string, items: RowItem[], empty: string) => (
    <SettingsList title={title}>
      {items.length ? (
        items.map((item) => (
          <CatalogRow
            key={item.key}
            picture={item.picture}
            name={item.name}
            detail={item.detail}
            actions={
              <>
                {item.onSignIn && (
                  <Button
                    size="sm"
                    disabled={busy}
                    aria-label={`Sign in to ${item.name}`}
                    onClick={item.onSignIn}
                  >
                    Sign in
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${item.attached ? "Detach" : "Attach"} ${item.name}`}
                  disabled={busy || (!item.attached && item.attachDisabled)}
                  onClick={item.onToggle}
                >
                  {item.attached ? "Detach" : "Attach"}
                </Button>
              </>
            }
          />
        ))
      ) : (
        <li className="px-3 py-2.5 text-sm text-muted-foreground">{empty}</li>
      )}
    </SettingsList>
  );

  return (
    <div className="grid min-w-0 gap-6">
      <ResourceBoundary
        state={resourceState(managed)}
        name="remote connections"
        variant="compact"
        onRetry={() => void managed.refetch()}
      >
        {() => null}
      </ResourceBoundary>
      {renderGroup(
        "Attached",
        rows.filter((item) => item.attached),
        "No connections attached.",
      )}
      {renderGroup(
        "Available",
        rows.filter((item) => !item.attached),
        "No other connections available.",
      )}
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
      {managedSignIn && (
        <ManagedMcpSetupDialog
          tier={managedSignIn.tier}
          connectionId={managedSignIn.id}
          signInOnly
          onClose={() => setManagedSignIn(undefined)}
        />
      )}
      {desktopSignIn.target && (
        <McpSignInDialog
          name={desktopSignIn.target.name}
          added={false}
          pending={local.signIn.isPending}
          error={
            local.signIn.error &&
            new Error(mcpErrorMessage(local.signIn.error, "Couldn't sign in. Try again."))
          }
          onRetry={desktopSignIn.retry}
          onClose={desktopSignIn.cancel}
        />
      )}
    </div>
  );
}
