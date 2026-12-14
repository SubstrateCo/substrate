import { billingNoteMaxLength } from "@substrate/contracts/billing";
import type { OperatorBillingAction, OperatorWorkspace } from "@substrate/contracts/operator";

import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function ComplimentaryDialog({
  action,
  organization,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  action: OperatorBillingAction;
  organization: OperatorWorkspace;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onConfirm: (input: { note: string; until: string | null }) => void;
}) {
  const [note, setNote] = useState("");
  const [until, setUntil] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const granting = action === "comp";
  const confirm = () => {
    if (!note.trim()) {
      setInvalid("Enter a reason for this change.");
      return;
    }
    const date = until ? new Date(until) : null;
    if (granting && date && (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())) {
      setInvalid("Choose an expiry in the future.");
      return;
    }
    setInvalid(null);
    onConfirm({ note: note.trim(), until: granting && date ? date.toISOString() : null });
  };
  return (
    <ConfirmDialog
      title={
        granting
          ? `Grant complimentary access to ${organization.name}?`
          : `Remove complimentary access from ${organization.name}?`
      }
      description={
        granting
          ? "This grants workspace access without payment. Background billing sync cancels any existing Stripe subscription."
          : "This removes complimentary access and starts a fresh 14-day trial now. It does not create a paid subscription. The workspace owner starts a subscription through Checkout."
      }
      confirmLabel={granting ? "Grant complimentary access" : "Remove complimentary access"}
      destructive={!granting}
      pending={pending}
      error={error}
      onClose={onClose}
      onConfirm={confirm}
    >
      <div className="space-y-4">
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-muted-foreground">Organization slug</dt>
            <dd className="wrap-anywhere">{organization.slug}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Organization ID</dt>
            <dd className="wrap-anywhere">{organization.id}</dd>
          </div>
        </dl>
        {granting && (
          <Field>
            <FieldLabel htmlFor="comp-until">Expires at (optional)</FieldLabel>
            <Input
              id="comp-until"
              type="datetime-local"
              value={until}
              onChange={(event) => {
                setUntil(event.target.value);
                setInvalid(null);
              }}
              disabled={pending}
            />
            <p className="text-sm text-muted-foreground">
              Your local time. Leave blank for no expiry.
            </p>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="comp-note">Reason</FieldLabel>
          <Textarea
            id="comp-note"
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setInvalid(null);
            }}
            maxLength={billingNoteMaxLength}
            disabled={pending}
            aria-required="true"
          />
          {invalid && <FieldError>{invalid}</FieldError>}
        </Field>
      </div>
    </ConfirmDialog>
  );
}
