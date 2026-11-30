import type { McpCatalogEntry, McpTransport } from "@substrate/contracts/harness-runtime";

import { Image } from "@/components/ui/image";
import { cn } from "cn";
import { Globe, SquareTerminal } from "lucide-react";

const tile = "grid size-8 shrink-0 place-items-center rounded-lg";

/** A catalog entry's color and initial, or an icon for a custom server. */
function FallbackBadge({
  entry,
  transport,
  className,
}: {
  entry?: McpCatalogEntry;
  transport: McpTransport;
  className?: string;
}) {
  // oxlint-disable-next-line design/no-decorative-class -- The badge shows the entry's initial.
  const initial = "bg-(--badge-color) text-sm font-semibold text-white";
  if (entry)
    return (
      <span
        aria-hidden="true"
        style={{ "--badge-color": entry.color }}
        className={cn(tile, initial, className)}
      >
        {entry.name.charAt(0)}
      </span>
    );
  const Icon = transport === "stdio" ? SquareTerminal : Globe;
  return (
    <span
      aria-hidden="true"
      className={cn(tile, "border bg-muted text-muted-foreground", className)}
    >
      <Icon className="size-4" />
    </span>
  );
}

/**
 * The server's own icon when it names one in its serverInfo, else the fallback badge. The icon
 * is a data URI from the desktop, so the renderer never loads a server's image itself.
 */
export function ConnectionBadge({
  entry,
  transport,
  icon,
  className,
}: {
  entry?: McpCatalogEntry;
  transport: McpTransport;
  icon?: string | null;
  className?: string;
}) {
  if (!icon) return <FallbackBadge entry={entry} transport={transport} className={className} />;
  const Glyph = transport === "stdio" ? SquareTerminal : Globe;
  return (
    <span
      aria-hidden="true"
      // Logos are drawn for light backgrounds, so the tile stays white in dark mode too.
      // oxlint-disable-next-line design/no-decorative-class -- The tile frames the server's logo.
      className={cn(tile, "overflow-hidden border bg-white p-1", className)}
    >
      <Image
        src={icon}
        className="size-full object-contain"
        fallback={<Glyph className="size-4 text-muted-foreground" />}
      />
    </span>
  );
}
