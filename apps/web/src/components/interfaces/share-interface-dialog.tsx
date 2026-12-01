import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";

import type { InterfaceDetail } from "@/api/interfaces/requests";
import type { AccessPerson } from "@/components/people/access-list";
import { ShareAccessDialog } from "@/components/records/share-access-dialog";

export function ShareInterfaceDialog({
  detail,
  people,
  pending,
  onSave,
  onClose,
}: {
  detail: InterfaceDetail;
  people: AccessPerson[];
  pending: boolean;
  onSave: (actorId: string, level: PermissionLevel | null) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <ShareAccessDialog
      name={detail.name}
      canManage={detail.level === "owner"}
      idPrefix="share-interface"
      description="Sharing an interface does not share its data. Each person sees the records they can already open."
      effect={(person, level) =>
        `${person} will ${level ? `be able to ${permissionVerbs[level]}` : "lose their direct access to"} ${detail.name}. They still see only the records their own access allows.`
      }
      people={people}
      members={detail.members}
      pending={pending}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
