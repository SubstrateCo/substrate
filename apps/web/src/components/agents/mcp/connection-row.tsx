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
  addAccount?: () => void;
  onAction: (kind: "remove" | "rotate" | "disconnect") => void;
}) {
  const entry = managedCatalogEntries.find((item) => item.url === connection.endpoint);
  const google = connection.endpoint === GOOGLE_WORKSPACE_ENDPOINT;
  const canDisconnect = connection.auth === "oauth" && connection.connected;
  const canRotate = connection.canManage && connection.auth !== "none";
  const signIn = connection.auth === "oauth" && !connection.connected;
  const toolsLabel = connection.tools.length ? "Tools" : "Choose tools";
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
        signIn ? (
          <Button
            size="sm"
            disabled={busy}
            aria-label={`Sign in to ${connection.name}`}
            onClick={openSetup}
          >
            Sign in
          </Button>
        ) : (
          (google || connection.canManage) &&
          connection.connected && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={google ? undefined : `Tools for ${connection.name}`}
              onClick={openSetup}
            >
              {google ? "Manage access" : toolsLabel}
            </Button>
          )
        )
      }
    >
      {(canDisconnect || connection.canManage) && (
        <>
          {google && addAccount && (
            <DropdownMenuItem disabled={busy} onSelect={addAccount}>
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
