import type { OperatorDirectoryUser } from "@substrate/contracts/operator";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { banUser } from "@/api/operator";
import { useOperator } from "@/components/auth/operator-context";
import { ImpactSummary } from "@/components/directory/impact-summary";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { banImpactQuery, operatorKeys } from "@/queries/operator/queries";

export function BanUserDialog({
  user,
  onClose,
  onBanned,
}: {
  user: OperatorDirectoryUser;
  onClose: () => void;
  onBanned?: () => void;
}) {
  const operator = useOperator();
  const [expectedUserId] = useState(operator.user.id);
  const client = useQueryClient();
  const impact = useQuery(banImpactQuery(expectedUserId, user.id));
  const mutation = useMutation({
    mutationFn: () =>
      banUser(user.id, {
        expectedUserId,
        confirmation: user.email,
        reason: "Banned by operator.",
      }),
    onSuccess: async () => {
      onBanned?.();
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
        !impact.data || impact.isFetching || blockers.length > 0 || impact.data.user.banned
      }
      onClose={onClose}
      onConfirm={() => mutation.mutate()}
    >
      <div className="space-y-4">
        <p className="text-sm wrap-anywhere text-muted-foreground">{user.email}</p>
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
      </div>
    </ConfirmDialog>
  );
}
