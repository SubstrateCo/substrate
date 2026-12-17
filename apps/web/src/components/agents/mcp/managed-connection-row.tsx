import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { CatalogRow } from "../device/configuration-page";
import { ConnectionBadge } from "./connection-badge";
import { managedConnectionStatus } from "./connection-labels";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { Button } from "@/components/ui/button";
import { managedCatalogEntries } from "@/lib/agents/mcp/managed-presets";
import { KeyRound, LogOut, Trash2 } from "lucide-react";

export function ManagedConnectionRow({
  connection,
  logos,
  busy,
  onConnect,
  onProbe,
  onRemove,
  onDisconnect,
  onRotate,
}: {
  connection: ManagedConnection;
  logos?: Readonly<Record<string, string>>;
  busy: boolean;
  onConnect: () => void;
  onProbe: () => void;
  onRemove: () => void;
  onDisconnect: () => void;
  onRotate: () => void;
}) {
  const entry = managedCatalogEntries.find((item) => item.url === connection.endpoint);
  const canDisconnect = connection.auth === "oauth" && connection.connected;
  return (
    <CatalogRow
      picture={<ConnectionBadge entry={entry} transport="http" icon={entry && logos?.[entry.id]} />}
      name={connection.name}
      detail={
        <>
          {!entry && <>{connection.endpoint} · </>}
          <span title={connection.tools.join("\n")}>{managedConnectionStatus(connection)}</span>
        </>
      }
      actions={
        <>
          {connection.auth === "oauth" && !connection.connected && (
            <Button
              size="sm"
              disabled={busy}
              aria-label={`Sign in to ${connection.name}`}
              onClick={onConnect}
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
              onClick={onProbe}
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
                  onClick={onDisconnect}
                >
                  <LogOut />
                </RowAction>
              )}
              {connection.canManage && connection.auth !== "none" && (
                <RowAction
                  label={`Rotate credential for ${connection.name}`}
                  disabled={busy}
                  onClick={onRotate}
                >
                  <KeyRound />
                </RowAction>
              )}
              {connection.canManage && (
                <RowAction
                  destructive
                  label={`Delete ${connection.name}`}
                  disabled={busy}
                  onClick={onRemove}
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
}
