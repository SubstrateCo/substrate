import { useId, useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorSelect } from "@/components/people/actor-select";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { actorIdentity } from "@/lib/actors/identity";

export type OwnerCandidate = { userId: string; name: string; image?: string | null };

/** Asks for the next owner of a conversation before an owner leaves it or hands it over. */
export function OwnerDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  candidates,
  pending,
  error,
  onConfirm,
  onClose,
  onRestoreFocus,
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
  const id = useId();
  const [owner, setOwner] = useState<string>();
  const chosen = candidates.find((person) => person.userId === owner);
  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      destructive={destructive}
      confirmDisabled={!owner}
      status={owner ? "" : "Choose a new owner"}
      pending={pending}
      error={error}
      onConfirm={() => owner && onConfirm(owner)}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    >
      <Field>
        <FieldLabel htmlFor={`${id}-owner`}>New owner</FieldLabel>
        <ActorSelect
          value={owner ?? null}
          unassigned={false}
          searchLabel="Search members"
          actors={candidates.map((person) => ({ ...person, entityId: person.userId }))}
          onChange={(next) => setOwner(next ?? undefined)}
          disabled={pending}
          trigger={<Button id={`${id}-owner`} type="button" variant="field" role="combobox" />}
        >
          {chosen && <ActorAvatar actor={actorIdentity(chosen)} size="xs" />}
          <span className="min-w-0 flex-1 truncate text-left">
            {chosen?.name ?? "Choose a member"}
          </span>
        </ActorSelect>
      </Field>
    </ConfirmDialog>
  );
}
