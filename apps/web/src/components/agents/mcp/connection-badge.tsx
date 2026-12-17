import type { McpCatalogEntry, McpTransport } from "@substrate/contracts/harness-runtime";

import google from "@/components/calendar/icons/google.svg";
import github from "@/components/links/icons/github-light.svg";
import { Image } from "@/components/ui/image";
import { cn } from "cn";
import { Globe, SquareTerminal } from "lucide-react";

const tile = "grid size-8 shrink-0 place-items-center rounded-lg";
const bundledLogos = new Map([
  ["github", github],
  ["managed-google-workspace", google],
  ["managed-google-developer-knowledge", google],
]);

/**
 * The server's own icon or its catalog logo, else the fallback badge. The icon is a data URI from
 * the desktop, so the renderer never loads a server's image itself.
 */
export function ConnectionBadge({
  entry,
  transport,
  icon: serverIcon,
  className,
}: {
  entry?: McpCatalogEntry;
  transport: McpTransport;
  icon?: string | null;
  className?: string;
}) {
  const icon = serverIcon ?? (entry && bundledLogos.get(entry.id));
  const Glyph = transport === "stdio" ? SquareTerminal : Globe;
  const initial = !icon && entry;
  const letter = "bg-(--badge-color) text-sm font-semibold text-white";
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
