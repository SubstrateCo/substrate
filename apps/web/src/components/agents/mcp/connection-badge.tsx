import type { McpCatalogEntry, McpTransport } from "@substrate/contracts/harness-runtime";

import { Image } from "@/components/ui/image";
import { cn } from "cn";
import { Globe, SquareTerminal } from "lucide-react";

const tile = "grid size-8 shrink-0 place-items-center rounded-lg";

/**
 * The server's own icon or its catalog logo, else the fallback badge. The icon is a data URI from
 * the desktop, so the renderer never loads a server's image itself.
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
  const Glyph = transport === "stdio" ? SquareTerminal : Globe;
  const initial = !icon && entry;
  // oxlint-disable-next-line design/no-decorative-class -- The badge shows the entry's initial.
  const letter = "bg-(--badge-color) text-sm font-semibold text-white";
  // oxlint-disable-next-line design/no-decorative-class -- Logos need a white background in both themes.
  const logo = "overflow-hidden border bg-white p-1";
  const fallback = entry ? letter : "border bg-muted text-muted-foreground";
  return (
    <span
      aria-hidden="true"
      style={initial ? { "--badge-color": initial.color } : undefined}
      className={cn(tile, icon ? logo : fallback, className)}
    >
      {icon ? (
        <Image
          src={icon}
          className="size-full object-contain"
          fallback={<Glyph className="size-4 text-muted-foreground" />}
        />
      ) : (
        (entry?.name.charAt(0) ?? <Glyph className="size-4" />)
      )}
    </span>
  );
}
