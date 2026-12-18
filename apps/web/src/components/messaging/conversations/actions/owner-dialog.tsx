import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ActorSelectField } from "@/components/people/actor-select-field";

export type OwnerCandidate = { userId: string; name: string; image?: string | null };

/** Asks for the next owner of a conversation before an owner leaves it or hands it over. */
export function OwnerDialog({
  candidates,
  pending,
  onConfirm,
  ...dialog
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  candidates: OwnerCandidate[];
  pending: boolean;
  error: Error | null;
  onConfirm: (userId: string) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const [owner, setOwner] = useState<string>();
  return (
    <ConfirmDialog
      {...dialog}
      confirmDisabled={!owner}
      status={owner ? "" : "Choose a new owner"}
      pending={pending}
      onConfirm={() => owner && onConfirm(owner)}
    >
      <ActorSelectField
        label="New owner"
        placeholder="Choose a member"
        value={owner ?? null}
        unassigned={false}
        searchLabel="Search members"
        actors={candidates.map((person) => ({ ...person, entityId: person.userId }))}
        onChange={(next) => setOwner(next ?? undefined)}
        disabled={pending}
      />
    </ConfirmDialog>
  );
}
