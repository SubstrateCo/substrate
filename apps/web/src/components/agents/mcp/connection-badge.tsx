import {
  mcpCatalog,
  mcpCatalogEntry,
  type McpCatalogEntry,
  type McpConnectionView,
  type McpTransport,
} from "@substrate/contracts/harness-runtime";

import { skipToken, useQuery } from "@tanstack/react-query";

import google from "@/components/calendar/icons/google.svg";
import github from "@/components/links/icons/github-light.svg";
import { Image } from "@/components/ui/image";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { queryKeys } from "@/queries/keys";
import { cn } from "cn";
import { Globe, SquareTerminal } from "lucide-react";

const bundledLogos = new Map([
  ["github", github],
  ["managed-google-workspace", google],
  ["managed-google-developer-knowledge", google],
]);

// Query parameters can select tools or authentication without changing the provider.
function endpoint(url: string) {
  const { origin, pathname } = new URL(url);
  return origin + pathname;
}

const byEndpoint = new Map(mcpCatalog.map((entry) => [endpoint(entry.url), entry]));

export function DesktopConnectionBadge({
  view,
  logos,
}: {
  view: McpConnectionView;
  logos?: Record<string, string>;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const { connection, updatedAt } = view;
  // Match display metadata only. A custom connection keeps its own authentication settings.
  const entry =
    mcpCatalogEntry(connection.catalogId) ??
    (connection.transport !== "stdio" ? byEndpoint.get(endpoint(connection.url)) : undefined);
  const icon = view.icon ?? (entry && (logos?.[entry.id] ?? bundledLogos.get(entry.id)));
  const controller =
    !icon &&
    connection.transport !== "stdio" &&
    (!entry || logos) &&
    desktopMcpConnections(organizationId);
  const favicon = useQuery({
    queryKey: queryKeys.mcpFavicon(userId, organizationId, connection.id, updatedAt),
    queryFn: controller ? () => controller.favicon(connection.id, updatedAt) : skipToken,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return (
    <ConnectionBadge
      entry={entry}
      transport={connection.transport}
      icon={icon ?? favicon.data ?? undefined}
    />
  );
}

/** Server's own icon or catalog logo, else fallback badge. Never loads untrusted remote images. */
export function ConnectionBadge({
  entry,
  transport,
  icon: serverIcon,
  className,
}: {
  entry?: McpCatalogEntry;
  transport: McpTransport;
  icon?: string;
  className?: string;
}) {
  const icon = serverIcon ?? (entry && bundledLogos.get(entry.id));
  const Glyph = transport === "stdio" ? SquareTerminal : Globe;
  const fallback = entry
    ? "bg-(--badge-color) text-sm font-semibold text-white"
    : "border bg-muted text-muted-foreground";
  return (
    <span
      aria-hidden="true"
      style={!icon && entry ? { "--badge-color": entry.color } : undefined}
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg",
        icon ? "overflow-hidden border bg-white p-1" : fallback,
        className,
      )}
    >
      {icon ? (
        <Image
          src={icon}
          layout="fill"
          fit="contain"
          fallback={<Glyph className="size-4 text-muted-foreground" />}
        />
      ) : (
        (entry?.name.charAt(0) ?? <Glyph className="size-4" />)
      )}
    </span>
  );
}
