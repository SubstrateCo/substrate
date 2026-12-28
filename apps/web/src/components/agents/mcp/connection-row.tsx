import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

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
import { KeyRound, LogOut, Trash2 } from "lucide-react";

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
  onAction,
}: {
  connection: ManagedConnection;
  logos?: Readonly<Record<string, string>>;
  busy: boolean;
  openSetup: () => void;
  onAction: (kind: "remove" | "rotate" | "disconnect") => void;
}) {
  const entry = managedCatalogEntries.find((item) => item.url === connection.endpoint);
  const canDisconnect = connection.auth === "oauth" && connection.connected;
  const canRotate = connection.canManage && connection.auth !== "none";
  const signIn = connection.auth === "oauth" && !connection.connected;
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
          connection.canManage &&
          connection.connected && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Tools for ${connection.name}`}
              onClick={openSetup}
            >
              {connection.tools.length ? "Tools" : "Choose tools"}
            </Button>
          )
        )
      }
    >
      {(canDisconnect || connection.canManage) && (
        <>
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
