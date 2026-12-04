import { taskLinkRelationLabels, taskLinkRelations } from "@substrate/contracts/tasks/links";

import { useState, type ReactNode } from "react";

import { TaskBlockedCue } from "../list/task-list-item";
import type { TaskRelation } from "./task-relations";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { RowAction } from "@/components/layout/actions/row-actions";
import { RecordSection } from "@/components/layout/record-section";
import { RelatedRecords, type RecordRelation } from "@/components/records/related/related-records";
import { Unlink } from "lucide-react";

export function TaskLinks({
  relations,
  blocked,
  onRemove,
  pending = false,
  add,
}: {
  relations: TaskRelation[];
  blocked: boolean;
  onRemove?: (linkId: string) => void;
  pending?: boolean;
  add?: ReactNode;
}) {
  const [removing, setRemoving] = useState<TaskRelation | null>(null);
  const visible = relations.filter((row) => row.other && row.relation !== "related_to");
  return (
    <RecordSection
      aria-label="Linked tasks"
      title="Linked tasks"
      count={visible.length || undefined}
      cue={blocked && <TaskBlockedCue />}
      actions={add}
    >
      {!visible.length && <ContentNotice variant="inline" title="No linked tasks" />}
      {taskLinkRelations
        .filter((relation) => relation !== "related_to")
        .map((relation) => {
          const rows = visible.filter((row) => row.relation === relation);
          if (!rows.length) return null;
          const label = taskLinkRelationLabels[relation];
          return (
            <div key={relation} role="group" aria-label={label}>
              <RelatedRecords
                records={rows.flatMap<RecordRelation>(({ other }) =>
                  other
                    ? [
                        {
                          entityId: other.entityId,
                          entityType: "task",
                          title: other.title,
                          archived: false,
                          location: other.projectEntityId,
                          relation: label,
                          direction: "none",
                        },
                      ]
                    : [],
                )}
                renderActions={
                  onRemove
                    ? (record) => (
                        <RowAction
                          label={`Unlink ${record.title}`}
                          destructive
                          disabled={pending}
                          onClick={() =>
                            setRemoving(
                              rows.find((row) => row.other?.entityId === record.entityId) ?? null,
                            )
                          }
                        >
                          <Unlink aria-hidden="true" />
                        </RowAction>
                      )
                    : undefined
                }
              />
            </div>
          );
        })}
      {removing && onRemove && (
        <ConfirmDialog
          title={`Unlink ${removing.other?.title ?? "task"}?`}
          description="Remove this task relation. Both tasks and their access stay unchanged."
          destructive
          confirmLabel="Unlink task"
          pending={pending}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            onRemove(removing.id);
            setRemoving(null);
          }}
        />
      )}
    </RecordSection>
  );
}
