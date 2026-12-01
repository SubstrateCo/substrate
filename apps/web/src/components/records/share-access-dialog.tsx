import { permissionLabels, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useState, type ComponentProps, type ReactNode } from "react";

import { SharePeopleForm } from "./share-people-form";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { modalDialogProps } from "@/components/feedback/modal-dialog";
import { AccessList, type AccessPerson } from "@/components/people/access-list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldDescription } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";

type Change = { people: AccessPerson[]; level: PermissionLevel | null };

export function ShareAccessDialog({
  name,
  idPrefix,
  description,
  effect,
  people,
  members,
  pending,
  canManage = true,
  labels = permissionLabels,
  ownerNoun = "owner",
  accessNote = "Direct access · These people’s agents use the same access.",
  onSave,
  onClose,
  onRestoreFocus,
  loading = false,
  loadError,
  onRetry,
}: {
  name: string;
  idPrefix: string;
  description: ReactNode;
  effect: (person: string, level: PermissionLevel | null) => string;
  people: readonly AccessPerson[];
  members: ComponentProps<typeof AccessList>["members"];
  pending: boolean;
  canManage?: boolean;
  labels?: Record<PermissionLevel, string>;
  ownerNoun?: string;
  accessNote?: ReactNode;
  onSave: (actorId: string, level: PermissionLevel | null) => Promise<void>;
  onClose: () => void;
  onRestoreFocus?: () => void;
  loading?: boolean;
  loadError?: Error | null;
  onRetry?: () => void;
}) {
  const [recipients, setRecipients] = useState<PickedRecipient[]>([]);
  const [change, setChange] = useState<Change | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<Error | null>(null);
  const [status, setStatus] = useState("");
  const busy = pending || saving;
  const available = people.filter(
    (person) => !members.some((member) => member.actorEntityId === person.entityId),
  );
  const modal = modalDialogProps({ pending: busy, onClose, onRestoreFocus });
  const review = (next: Change) => {
    setSaveError(null);
    setStatus("");
    setChange(next);
  };
  const apply = async () => {
    if (!change || busy || !canManage) return;
    setSaving(true);
    setSaveError(null);
    const completed = new Set<string>();
    try {
      for (const person of change.people) {
        await onSave(person.entityId, change.level);
        completed.add(person.entityId);
      }
      setStatus(change.level === null ? "Direct access removed." : "Access updated.");
      setChange(null);
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause : new Error("Couldn’t change access."));
      setChange({
        ...change,
        people: change.people.filter((person) => !completed.has(person.entityId)),
      });
    } finally {
      setRecipients((current) =>
        current.filter((recipient) => !completed.has(recipient.person?.id ?? "")),
      );
      setSaving(false);
    }
  };
  return (
    <>
      <Dialog {...modal.root}>
        <DialogContent {...modal.content}>
          <DialogHeader>
            <DialogTitle>{canManage ? `Share ${name}` : `${name} access`}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {loading && <LoadingState label="Loading access" variant="compact" rows={2} />}
            {!loading && loadError && (
              <ErrorState title="Couldn’t load access" variant="compact" onRetry={onRetry} />
            )}
            {!loading && !loadError && (
              <div className="grid min-w-0 gap-6">
                {canManage && (
                  <SharePeopleForm
                    id={`${idPrefix}-people`}
                    people={available}
                    recipients={recipients}
                    onRecipientsChange={setRecipients}
                    labels={labels}
                    pending={busy}
                    onReview={(people, level) => review({ people, level })}
                  />
                )}
                <section className="grid min-w-0 gap-2" aria-label="Access">
                  <div className="grid gap-1">
                    <Heading level={3} variant="label">
                      People with access
                    </Heading>
                    <FieldDescription>{accessNote}</FieldDescription>
                  </div>
                  <AccessList
                    people={people}
                    members={members}
                    pending={busy}
                    labels={labels}
                    ownerNoun={ownerNoun}
                    onChange={
                      canManage
                        ? (person, next) => review({ people: [person], level: next })
                        : undefined
                    }
                    onRemove={
                      canManage ? (person) => review({ people: [person], level: null }) : undefined
                    }
                  />
                  {canManage &&
                    members.filter((member) => member.level === "owner").length === 1 && (
                      <FieldDescription>
                        Add another {ownerNoun} before changing or removing the only {ownerNoun}.
                      </FieldDescription>
                    )}
                </section>
              </div>
            )}
            {status && (
              <p role="status" className="text-sm text-muted-foreground">
                {status}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {change && (
        <ConfirmDialog
          title={change.level === null ? "Remove direct access?" : "Change access?"}
          description={
            change.people.length === 1
              ? effect(change.people[0]!.name, change.level)
              : `Share ${name} with ${change.people.length} people?`
          }
          destructive={change.level === null}
          confirmLabel={change.level === null ? "Remove access" : "Share"}
          pending={busy}
          error={saveError}
          errorDescription="Couldn’t change access. Any completed changes are saved. Try again for the remaining people."
          onClose={() => {
            setChange(null);
            setSaveError(null);
          }}
          onConfirm={() => {
            void apply();
          }}
        >
          {change.people.length > 1 && (
            <ul className="grid gap-2 text-sm">
              {change.people.map((person) => (
                <li key={person.entityId}>{effect(person.name, change.level)}</li>
              ))}
            </ul>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
