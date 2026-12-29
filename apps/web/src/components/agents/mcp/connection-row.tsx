import type { McpCatalogEntry } from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";
import { GOOGLE_WORKSPACE_ENDPOINT } from "@substrate/contracts/mcp-connections/google";

import type { ReactNode } from "react";

import { CatalogRow } from "../catalog/catalog-row";
import { ConnectionBadge } from "./connection-badge";
import { managedConnectionStatus } from "./connection-labels";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { managedCatalogEntries } from "@/lib/agents/mcp/managed-presets";
import { KeyRound, LogOut, Trash2, ListChecks, UserPlus } from "lucide-react";

export function ConnectionRow({
  picture,
  name,
  detail,
  primary,
  children,
}: {
  picture: ReactNode;
  name: string;
  detail: ReactNode;
  primary?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <CatalogRow
      picture={picture}
      name={name}
      detail={detail}
      actions={
        children ? (
          <>
            {primary}
            <DropdownMenu>
              <MoreActionsTrigger label={`Actions for ${name}`} />
              <DropdownMenuContent align="end">{children}</DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          primary
        )
      }
    />
  );
}

export function ManagedConnectionRow({
  connection,
  logos,
  busy,
  openSetup,
  openAdvanced,
  addAccount,
  onAction,
}: {
  connection: ManagedConnection;
  logos?: Readonly<Record<string, string>>;
  busy: boolean;
  openSetup: () => void;
  openAdvanced?: () => void;
  addAccount?: (entry: McpCatalogEntry) => void;
  onAction: (kind: "remove" | "rotate" | "disconnect") => void;
}) {
  const entry = managedCatalogEntries.find((item) => item.url === connection.endpoint);
  const google = connection.endpoint === GOOGLE_WORKSPACE_ENDPOINT;
  const canDisconnect = connection.auth === "oauth" && connection.connected;
  const canRotate = connection.canManage && connection.auth !== "none";
  const setup = connection.connected ? google || connection.canManage : connection.auth === "oauth";
  const label = google ? "Manage access" : "Configure tools";
  const accessibleLabel = google ? undefined : `Tools for ${connection.name}`;
  return (
    <ConnectionRow
      picture={<ConnectionBadge entry={entry} transport="http" icon={entry && logos?.[entry.id]} />}
      name={connection.name}
      detail={
        <>
          {!entry && <>{connection.endpoint} · </>}
          <span title={connection.tools.join("\n")}>{managedConnectionStatus(connection)}</span>
        </>
      }
      primary={
        setup && (
          <Button
            size="sm"
            variant={connection.connected ? "outline" : "default"}
            disabled={busy}
            aria-label={connection.connected ? accessibleLabel : `Sign in to ${connection.name}`}
            onClick={openSetup}
          >
            {connection.connected ? label : "Sign in"}
          </Button>
        )
      }
    >
      {(canDisconnect || connection.canManage) && (
        <>
          {google && entry && addAccount && (
            <DropdownMenuItem disabled={busy} onSelect={() => addAccount(entry)}>
              <UserPlus />
              Add Google account
            </DropdownMenuItem>
          )}
          {google && openAdvanced && connection.connected && (
            <DropdownMenuItem disabled={busy} onSelect={openAdvanced}>
              <ListChecks />
              Configure tools
            </DropdownMenuItem>
          )}
          {canDisconnect && (
            <DropdownMenuItem disabled={busy} onSelect={() => onAction("disconnect")}>
              <LogOut /> Disconnect my account
            </DropdownMenuItem>
          )}
          {canRotate && (
            <DropdownMenuItem disabled={busy} onSelect={() => onAction("rotate")}>
              <KeyRound /> Rotate credential
            </DropdownMenuItem>
          )}
          {connection.canManage && (
            <>
              {canRotate && <DropdownMenuSeparator />}
              <DropdownMenuItem
                variant="destructive"
                disabled={busy}
                onSelect={() => onAction("remove")}
              >
                <Trash2 /> Delete connection
              </DropdownMenuItem>
            </>
          )}
        </>
      )}
    </ConnectionRow>
  );
}
