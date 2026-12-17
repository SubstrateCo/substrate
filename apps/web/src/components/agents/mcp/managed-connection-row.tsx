import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { CatalogRow } from "../device/configuration-page";
import { ConnectionBadge } from "./connection-badge";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import { managedCatalogEntries } from "@/lib/agents/mcp/managed-presets";
import { Trash2 } from "lucide-react";

export function ManagedConnectionRow({
  connection,
  logos,
  agentId,
  busy,
  onAssign,
  onConnect,
  onProbe,
  onRemove,
  onDisconnect,
  onRotate,
}: {
  connection: ManagedConnection;
  logos?: Readonly<Record<string, string>>;
  agentId: string;
  busy: boolean;
  onAssign: (enabled: boolean) => void;
  onConnect: () => void;
  onProbe: () => void;
  onRemove: () => void;
  onDisconnect: () => void;
  onRotate: () => void;
}) {
  const enabled = connection.agentIds.includes(agentId);
  const entry = managedCatalogEntries.find((item) => item.url === connection.endpoint);
  let authority = "Credential needed";
  if (connection.auth === "oauth")
    authority = connection.connected ? "Signed in" : "Sign in needed";
  else if (connection.auth === "none") authority = "Anonymous";
  else if (connection.connected)
    authority = connection.tier === "personal" ? "Personal credential" : "Shared service";
  return (
    <CatalogRow
      picture={<ConnectionBadge entry={entry} transport="http" icon={entry && logos?.[entry.id]} />}
      name={connection.name}
      detail={
        <>
          {connection.endpoint}
          <br />
          <span title={[...connection.tools, ...(connection.oauth?.scopes ?? [])].join("\n")}>
            {authority} · {connection.tools.length}{" "}
            {connection.tools.length === 1 ? "tool" : "tools"}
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
              onClick={onConnect}
            >
              Sign in
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy || (!enabled && (!connection.connected || !connection.tools.length))}
            aria-label={`${enabled ? "Detach" : "Attach"} ${connection.name}`}
            onClick={() => onAssign(!enabled)}
          >
            {enabled ? "Detach" : "Attach"}
          </Button>
          {connection.canManage && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Tools for ${connection.name}`}
              onClick={onProbe}
            >
              Tools
            </Button>
          )}
          {connection.auth === "oauth" && connection.connected && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Disconnect ${connection.name}`}
              onClick={onDisconnect}
            >
              Disconnect my account
            </Button>
          )}
          {connection.canManage && connection.auth !== "none" && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Rotate credential for ${connection.name}`}
              onClick={onRotate}
            >
              Rotate credential
            </Button>
          )}
          {connection.canManage && (
            <ActionTooltip label={`Delete ${connection.name}`}>
              <Button
                variant="outline"
                size="icon-sm"
                disabled={busy}
                aria-label={`Delete ${connection.name}`}
                onClick={onRemove}
              >
                <Trash2 />
              </Button>
            </ActionTooltip>
          )}
        </>
      }
    />
  );
}
