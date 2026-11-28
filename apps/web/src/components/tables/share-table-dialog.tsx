import type { TableDetail } from "./types";
import { ShareAccessDialog, type AccessLevel } from "@/components/records/share-access-dialog";

export function ShareTableDialog({
  detail,
  pending,
  error,
  onSave,
  onClose,
}: {
  detail: TableDetail;
  pending: boolean;
  error: Error | null;
  onSave: (actorId: string, level: AccessLevel | null) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <ShareAccessDialog
      kind="Table"
      idPrefix="share"
      description="Share the whole table, not individual rows or views. Assignment alone never grants access."
      effect={(person, level) =>
        `${person} will ${level ? `have ${level} access` : "lose their direct grant"} to ${detail.table.name} and all its rows. Organization owners and admins retain access. Agents use their owner's access.`
      }
      people={detail.actors.filter((actor) => actor.type === "human")}
      members={detail.table.members}
      pending={pending}
      error={error}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
