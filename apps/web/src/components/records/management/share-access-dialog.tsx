import { permissionLabels, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useMutation } from "@tanstack/react-query";

import { useState, type ComponentProps, type ReactNode } from "react";

import { SharePeopleForm } from "./share-people-form";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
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

/** Carries the people whose access changed before one change failed. */
class ShareAccessError extends Error {
  readonly completed: ReadonlySet<string>;
  override readonly cause: Error;
  constructor(completed: ReadonlySet<string>, cause: unknown) {
    const error = cause instanceof Error ? cause : new Error("Couldn’t change access.");
    super(error.message);
    this.completed = completed;
    this.cause = error;
  }
}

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
  children,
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
  /** More access sections, shown after the people with access. */
  children?: ReactNode;
}) {
  const [recipients, setRecipients] = useState<PickedRecipient[]>([]);
  const [change, setChange] = useState<Change | null>(null);
  const [status, setStatus] = useState("");
  const removeRecipients = (completed: ReadonlySet<string>) =>
    setRecipients((current) =>
      current.filter((recipient) => !completed.has(recipient.person?.id ?? "")),
    );
  const mutation = useMutation<void, ShareAccessError, Change>({
    mutationFn: async (next) => {
      const completed = new Set<string>();
      try {
        for (const person of next.people) {
          await onSave(person.entityId, next.level);
          completed.add(person.entityId);
        }
      } catch (cause) {
        throw new ShareAccessError(completed, cause);
      }
    },
    onSuccess: (_, next) => {
      setStatus(next.level === null ? "Direct access removed." : "Access updated.");
      setChange(null);
      removeRecipients(new Set(next.people.map((person) => person.entityId)));
    },
    onError: (error, next) => {
      setChange({
        ...next,
        people: next.people.filter((person) => !error.completed.has(person.entityId)),
      });
      removeRecipients(error.completed);
    },
  });
  const busy = pending || mutation.isPending;
  const available = people.filter(
    (person) => !members.some((member) => member.actorEntityId === person.entityId),
  );
  const modal = modalDialogProps({ pending: busy, onClose, onRestoreFocus });
  const review = (next: Change) => {
    mutation.reset();
    setStatus("");
    setChange(next);
  };
  const apply = () => {
    if (!change || busy || !canManage) return;
    mutation.mutate(change);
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
                {children}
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
          error={mutation.error?.cause}
          errorDescription="Couldn’t change access. Any completed changes are saved. Try again for the remaining people."
          onClose={() => {
            setChange(null);
            mutation.reset();
          }}
          onConfirm={apply}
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
