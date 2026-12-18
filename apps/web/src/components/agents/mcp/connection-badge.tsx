import type { McpCatalogEntry, McpTransport } from "@substrate/contracts/harness-runtime";

import google from "@/components/calendar/icons/google.svg";
import github from "@/components/links/icons/github-light.svg";
import { Image } from "@/components/ui/image";
import { cn } from "cn";
import { Globe, SquareTerminal } from "lucide-react";

const bundledLogos = new Map([
  ["github", github],
  ["managed-google-workspace", google],
  ["managed-google-developer-knowledge", google],
]);

/** Server's own icon or catalog logo, else fallback badge. Never loads untrusted remote images. */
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
