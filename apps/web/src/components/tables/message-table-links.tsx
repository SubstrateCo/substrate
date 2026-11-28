import { Link } from "@tanstack/react-router";

import type { MessagePageContext } from "@/api/context/links";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { tableLink } from "@/lib/navigation/record-links";
import { Table2 } from "lucide-react";

export function MessageTableLinks({ links }: { links: MessagePageContext["links"] }) {
  const { organizationId } = useWorkspaceScope();
  const tables = links.filter(
    (link) => link.entityType === "table" || link.entityType === "table_row",
  );
  if (!tables.length) return null;
  return (
    <div className="mt-2 space-y-1" aria-label="Linked tables and rows">
      {tables.map((link) => (
        <div
          key={`${link.entityId}:${link.purpose}`}
          className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Table2 className="size-3.5" aria-hidden="true" />
          <span>{link.purpose === "source" ? "Created in" : "Linked to"}</span>
          <Link
            {...tableLink(organizationId, link.tableEntityId ?? link.entityId)}
            className="text-primary underline-offset-4 hover:underline"
          >
            {link.tableName ?? link.title}
          </Link>
          {link.entityType === "table_row" && (
            <>
              <span aria-hidden="true">→</span>
              <Link
                {...tableLink(organizationId, link.tableEntityId, link.entityId)}
                aria-label={`${link.tableName ?? "Table"} → ${link.title}`}
                className="text-primary underline-offset-4 hover:underline"
              >
                {link.title}
              </Link>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
