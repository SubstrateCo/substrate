import { InlineNotice } from "@/components/feedback/inline-notice";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Archive, RotateCcw } from "lucide-react";

const effects = {
  project: { restore: "Restore project", readOnly: "This project and its tasks are read-only." },
  task: { restore: "Restore task", readOnly: "This task is read-only." },
};

/** The archive banner of a project or a task, with the one action that restores it. */
export function ArchivedNotice({
  kind,
  archivedAt,
  archivedBy,
  restorePending = false,
  onRestore,
}: {
  kind: keyof typeof effects;
  archivedAt: string;
  archivedBy?: string;
  restorePending?: boolean;
  onRestore?: () => void;
}) {
  const copy = effects[kind];
  return (
    <InlineNotice
      icon={Archive}
      action={
        onRestore && (
          <Button variant="outline" size="sm" disabled={restorePending} onClick={onRestore}>
            <RotateCcw aria-hidden="true" />
            {copy.restore}
          </Button>
        )
      }
    >
      Archived {archivedBy ? `by ${archivedBy} ` : ""}on{" "}
      <Timestamp value={archivedAt} format="date" />. {copy.readOnly}
    </InlineNotice>
  );
}
