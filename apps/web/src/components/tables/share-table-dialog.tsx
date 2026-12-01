import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";

import type { TableDetail } from "./types";
import { ShareAccessDialog } from "@/components/records/share-access-dialog";

export function ShareTableDialog({
  detail,
  pending,
  onSave,
  onClose,
}: {
  detail: TableDetail;
  pending: boolean;
  onSave: (actorId: string, level: PermissionLevel | null) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <ShareAccessDialog
      name={detail.table.name}
      canManage={detail.table.level === "owner"}
      idPrefix="share"
      description="Share the whole table, not individual rows or views. Assignment alone never grants access."
      effect={(person, level) =>
        `${person} will ${level ? `be able to ${permissionVerbs[level]}` : "lose direct access to"} ${detail.table.name} and all its rows. Agents use their owner's access.`
      }
      people={detail.actors.filter((actor) => actor.type === "human")}
      members={detail.table.members}
      pending={pending}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
