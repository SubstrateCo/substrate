import type { TaskLinkView } from "@substrate/contracts/tasks/links";

import { taskRelations } from "../links/task-relations";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { recordLink } from "@/lib/navigation/record-links";
import { Ban } from "lucide-react";

export function TaskBlockers({
  links,
  taskId,
  organizationId,
}: {
  links: readonly TaskLinkView[];
  taskId: string;
  organizationId: string;
}) {
  const blockers = taskRelations(links, taskId).filter((relation) => relation.blocking);
  if (!blockers.length) return null;
  return (
    <section aria-label="Blockers" className="grid min-w-0 gap-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Ban aria-hidden="true" className="size-3.5 text-destructive" />
        Blocked by
      </div>
      <ul className="grid gap-2">
        {blockers.map(({ id, other }) => (
          <li key={id} className="min-w-0 text-sm wrap-anywhere">
            {other ? (
              <IntentLink
                intent={{ organizationId, kind: "record", id: other.entityId }}
                {...recordLink(organizationId, {
                  entityType: "task",
                  entityId: other.entityId,
                  location: other.projectEntityId,
                })}
                className="hover:underline"
              >
                {other.title}
              </IntentLink>
            ) : (
              <span className="text-muted-foreground">A task you can’t open</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
