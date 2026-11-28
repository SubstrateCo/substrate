import type { InterfaceDetail } from "@/api/interfaces/requests";
import { ShareAccessDialog, type AccessLevel } from "@/components/records/share-access-dialog";

export function ShareInterfaceDialog({
  detail,
  people,
  pending,
  error,
  onSave,
  onClose,
}: {
  detail: InterfaceDetail;
  people: { entityId: string; name: string }[];
  pending: boolean;
  error: Error | null;
  onSave: (actorId: string, level: AccessLevel | null) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <ShareAccessDialog
      kind="Interface"
      idPrefix="share-interface"
      description="Sharing an interface does not share its data. Each person sees the records they can already open."
      effect={(person, level) =>
        `${person} will ${level ? `have ${level} access to` : "lose their direct grant to"} ${detail.name}. They still see only the records their own access allows.`
      }
      people={people}
      members={detail.members}
      pending={pending}
      error={error}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
