import { useState } from "react";

import type { TableDetail } from "./types";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { FormDialog } from "@/components/feedback/form-dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

type Level = "view" | "comment" | "edit" | "owner";
const levels: Level[] = ["view", "comment", "edit", "owner"];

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
  onSave: (actorId: string, level: Level | null) => Promise<void>;
  onClose: () => void;
}) {
  const people = detail.actors.filter((actor) => actor.type === "human");
  const [actorId, setActorId] = useState(people[0]?.entityId ?? "");
  const [level, setLevel] = useState<Level | "remove">("view");
  const [confirming, setConfirming] = useState(false);
  const person = people.find((person) => person.entityId === actorId);
  const current = detail.table.members.find((member) => member.actorEntityId === actorId)?.level;
  if (confirming)
    return (
      <ConfirmDialog
        title={level === "remove" ? "Remove table access?" : "Change table access?"}
        destructive={level === "remove"}
        description={`${person?.name ?? "This person"} will ${level === "remove" ? "lose their direct grant" : `have ${level} access`} to ${detail.table.name} and all its rows. Organization owners and admins retain access. Agents use their owner's access.`}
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
      title="Table access"
      description="Share the whole table, not individual rows or views. Assignment alone never grants access."
      saveLabel="Review access change"
      pending={false}
      disabled={!actorId}
      onClose={onClose}
      onSubmit={() => setConfirming(true)}
    >
      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="share-person">Person</Label>
          <NativeSelect
            id="share-person"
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
          <Label htmlFor="share-level">Access</Label>
          <NativeSelect
            id="share-level"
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
