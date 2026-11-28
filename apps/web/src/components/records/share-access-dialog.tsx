import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { FormDialog } from "@/components/feedback/form-dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

export type AccessLevel = "view" | "comment" | "edit" | "owner";
const levels: AccessLevel[] = ["view", "comment", "edit", "owner"];

/** Grants or removes one person's direct access to a shared record, after a confirmation. */
export function ShareAccessDialog({
  kind,
  idPrefix,
  description,
  effect,
  people,
  members,
  pending,
  error,
  onSave,
  onClose,
}: {
  /** The record's kind as a title word, such as "Table". */
  kind: string;
  idPrefix: string;
  description: string;
  /** What the change does, as a sentence, for the confirmation. */
  effect: (person: string, level: AccessLevel | null) => string;
  people: { entityId: string; name: string }[];
  members: { actorEntityId: string; level: AccessLevel }[];
  pending: boolean;
  error: Error | null;
  onSave: (actorId: string, level: AccessLevel | null) => Promise<void>;
  onClose: () => void;
}) {
  const [actorId, setActorId] = useState(people[0]?.entityId ?? "");
  const [level, setLevel] = useState<AccessLevel | "remove">("view");
  const [confirming, setConfirming] = useState(false);
  const person = people.find((person) => person.entityId === actorId);
  const current = members.find((member) => member.actorEntityId === actorId)?.level;
  const subject = kind.toLowerCase();
  if (confirming)
    return (
      <ConfirmDialog
        title={level === "remove" ? `Remove ${subject} access?` : `Change ${subject} access?`}
        destructive={level === "remove"}
        description={effect(person?.name ?? "This person", level === "remove" ? null : level)}
        confirmLabel={level === "remove" ? "Remove access" : "Grant access"}
        pending={pending}
        error={error}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          void onSave(actorId, level === "remove" ? null : level)
            .then(onClose)
            .catch(() => {});
        }}
      />
    );
  return (
    <FormDialog
      title={`${kind} access`}
      description={description}
      saveLabel="Review access change"
      pending={false}
      disabled={!actorId}
      onClose={onClose}
      onSubmit={() => setConfirming(true)}
    >
      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor={`${idPrefix}-person`}>Person</Label>
          <NativeSelect
            id={`${idPrefix}-person`}
            value={actorId}
            onChange={(event) => setActorId(event.target.value)}
          >
            {people.map((person) => (
              <NativeSelectOption key={person.entityId} value={person.entityId}>
                {person.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <p className="text-sm text-muted-foreground">
          Current direct access: {current ?? "No direct grant"}
        </p>
        <div className="grid gap-2">
          <Label htmlFor={`${idPrefix}-level`}>Access</Label>
          <NativeSelect
            id={`${idPrefix}-level`}
            value={level}
            onChange={(event) => {
              const next = event.target.value;
              if (next === "remove") setLevel("remove");
              const chosen = levels.find((level) => level === next);
              if (chosen) setLevel(chosen);
            }}
          >
            {levels.map((level) => (
              <NativeSelectOption key={level} value={level}>
                {level}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value="remove">Remove direct access</NativeSelectOption>
          </NativeSelect>
        </div>
      </div>
    </FormDialog>
  );
}
