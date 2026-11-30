import { Link } from "@tanstack/react-router";

import type { MessagePageContext } from "@/api/context/links";
import { entityKinds } from "@/components/context/entity-kinds";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, tableLink } from "@/lib/navigation/record-links";

export function MessageTableLinks({ links }: { links: MessagePageContext["links"] }) {
  const { organizationId } = useWorkspaceScope();
  const tables = links.filter(
    (link) => link.entityType === "table" || link.entityType === "table_row",
  );
  if (!tables.length) return null;
  return (
    <div className="mt-2 space-y-1" aria-label="Linked tables and rows">
      {tables.map((link) => {
        const Icon = entityKinds[link.entityType].icon;
        return (
          <div
            key={`${link.entityId}:${link.purpose}`}
            className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
          >
            <Icon className="size-3.5" aria-hidden="true" />
            <span>{link.purpose === "source" ? "Created in" : "Linked to"}</span>
            <Link
              {...tableLink(organizationId, link.location ?? link.entityId)}
              className="text-primary underline-offset-4 hover:underline"
            >
              {link.locationTitle ?? link.title}
            </Link>
            {link.entityType === "table_row" && (
              <>
                <span aria-hidden="true">→</span>
                <Link
                  {...recordLink(organizationId, link)}
                  aria-label={`${link.locationTitle ?? "Table"} → ${link.title}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {link.title}
                </Link>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
