import type { OperatorWorkspace } from "@substrate/contracts/operator";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { deleteOrganization } from "@/api/operator";
import { useOperator } from "@/components/auth/operator-context";
import { ImpactSummary } from "@/components/directory/impact-summary";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { deletionImpactQuery, operatorKeys } from "@/queries/operator/queries";

export function DeleteOrganizationDialog({
  organization,
  onClose,
  onDeleted,
}: {
  organization: OperatorWorkspace;
  onClose: () => void;
  onDeleted: (objectsRemoved: boolean) => void;
}) {
  const operator = useOperator();
  const [expectedUserId] = useState(operator.user.id);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const client = useQueryClient();
  const impact = useQuery(deletionImpactQuery(expectedUserId, organization.id));
  const mutation = useMutation({
    mutationFn: () =>
      deleteOrganization(organization.id, { expectedUserId, confirmation, reason: reason.trim() }),
    onSuccess: async (result) => {
      onDeleted(result.objectsRemoved);
      await client.invalidateQueries({ queryKey: operatorKeys.all });
    },
  });
  return (
    <ConfirmDialog
      title={`Delete ${organization.name} permanently?`}
      description="Delete this organization and its records, files, agents and meetings. Cancel its subscriptions. Its messages and threads in partner conversations are also removed. User accounts and other organizations remain. This cannot be undone."
      confirmLabel="Delete organization"
      destructive
      pending={mutation.isPending}
      error={mutation.error ?? impact.error}
      errorDescription="If deletion stopped partway, review the error and retry. Completed cleanup steps are safe to repeat."
      confirmDisabled={
        !impact.data ||
        impact.isFetching ||
        impact.isError ||
        confirmation !== impact.data.slug ||
        !reason.trim()
      }
      onClose={onClose}
      onConfirm={() => mutation.mutate()}
    >
      <div className="space-y-4">
        {impact.isPending && <ContentNotice title="Checking deletion impact" />}
        {impact.data && (
          <ImpactSummary
            items={[
              { label: "Members", count: impact.data.members },
              { label: "Records", count: impact.data.records },
              { label: "Agents", count: impact.data.agents },
              { label: "Files", count: impact.data.files },
            ]}
          />
        )}
        <Field>
          <FieldLabel htmlFor="delete-confirmation">Type {organization.slug} to confirm</FieldLabel>
          <Input
            id="delete-confirmation"
            value={confirmation}
            disabled={mutation.isPending}
            onChange={(event) => setConfirmation(event.target.value)}
            maxLength={200}
            autoComplete="off"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="delete-reason">Reason</FieldLabel>
          <Textarea
            id="delete-reason"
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
