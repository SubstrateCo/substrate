import type { OperatorDirectoryUser } from "@substrate/contracts/operator";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { banUser } from "@/api/operator";
import { useOperator } from "@/components/auth/operator-context";
import { ImpactSummary } from "@/components/directory/impact-summary";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { banImpactQuery, operatorKeys } from "@/queries/operator/queries";

export function BanUserDialog({
  user,
  onClose,
}: {
  user: OperatorDirectoryUser;
  onClose: () => void;
}) {
  const operator = useOperator();
  const [expectedUserId] = useState(operator.user.id);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const client = useQueryClient();
  const impact = useQuery(banImpactQuery(expectedUserId, user.id));
  const mutation = useMutation({
    mutationFn: () => banUser(user.id, { expectedUserId, confirmation, reason: reason.trim() }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: operatorKeys.all });
      onClose();
    },
  });
  const blockers = impact.data?.blockers ?? [];
  return (
    <ConfirmDialog
      title={`Ban ${user.name}?`}
      description="Permanently block sign-in, revoke sessions and credentials, and stop this user's agents and calendar sync. Shared records, memberships, history, passwords and 2FA are kept."
      confirmLabel="Ban user"
      destructive
      pending={mutation.isPending}
      error={mutation.error ?? impact.error}
      confirmDisabled={
        !impact.data ||
        impact.isFetching ||
        blockers.length > 0 ||
        impact.data.user.banned ||
        confirmation !== impact.data.user.email ||
        !reason.trim()
      }
      onClose={onClose}
      onConfirm={() => mutation.mutate()}
    >
      <div className="space-y-4">
        {impact.isPending && <ContentNotice title="Checking account impact" />}
        {impact.data && (
          <ImpactSummary
            items={[
              { label: "Workspaces", count: impact.data.user.memberships.length },
              { label: "Agents", count: impact.data.agents },
              { label: "Calendars", count: impact.data.calendars },
            ]}
          />
        )}
        {blockers.length > 0 && (
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        )}
        <Field>
          <FieldLabel htmlFor="ban-confirmation">Type {user.email} to confirm</FieldLabel>
          <Input
            id="ban-confirmation"
            value={confirmation}
            disabled={mutation.isPending}
            onChange={(event) => setConfirmation(event.target.value)}
            maxLength={200}
            autoComplete="off"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ban-reason">Reason</FieldLabel>
          <Textarea
            id="ban-reason"
            value={reason}
            disabled={mutation.isPending}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}
