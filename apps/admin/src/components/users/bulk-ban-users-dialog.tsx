import type { OperatorDirectoryUser } from "@substrate/contracts/operator";

import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { banUser, banUserInput } from "@/api/operator";
import { useOperator } from "@/components/auth/operator-context";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Button } from "@/components/ui/button";
import { banImpactQuery, operatorKeys } from "@/queries/operator/queries";

export function BulkBanUsersDialog({
  users,
  onClose,
  onBanned,
}: {
  users: OperatorDirectoryUser[];
  onClose: () => void;
  onBanned: (ids: string[]) => void;
}) {
  const operator = useOperator();
  const [expectedUserId] = useState(operator.user.id);
  const [banned, setBanned] = useState<string[]>([]);
  const client = useQueryClient();
  const impacts = useQueries({
    queries: users.map((user) => ({
      ...banImpactQuery(expectedUserId, user.id),
      enabled: !banned.includes(user.id),
    })),
  });
  const ready = users.filter((user, index) => {
    const impact = impacts[index]!;
    return (
      !banned.includes(user.id) &&
      user.id !== expectedUserId &&
      impact.data &&
      !impact.isFetching &&
      !impact.isError &&
      !impact.data.user.banned &&
      impact.data.blockers.length === 0
    );
  });
  const checking = impacts.some((impact) => impact.isFetching);
  const mutation = useMutation({
    mutationFn: async (targets: OperatorDirectoryUser[]) => {
      const results = await Promise.allSettled(
        targets.map((user) => banUser(user.id, banUserInput(expectedUserId, user.email))),
      );
      return results.map((result, index) => {
        const id = targets[index]!.id;
        if (result.status !== "rejected") return { id, error: null };
        const fallback = "Couldn't ban this user. Try again.";
        return {
          id,
          error:
            result.reason instanceof Error ? actionErrorMessage(result.reason, fallback) : fallback,
        };
      });
    },
    onSuccess: async (results) => {
      const ids = results.filter((result) => result.error === null).map((result) => result.id);
      const completed = [...banned, ...ids];
      setBanned(completed);
      onBanned(ids);
      await client.invalidateQueries({ queryKey: operatorKeys.all });
      if (completed.length === users.length) onClose();
    },
  });
  const skipped = users.length - ready.length - banned.length;
  const failures = [
    ...new Set(mutation.data?.flatMap((result) => (result.error ? [result.error] : [])) ?? []),
  ].join(" ");
  let status: string | undefined;
  if (checking) status = "Checking account impact…";
  else if (mutation.data) status = `${banned.length} of ${users.length} users banned.`;
  return (
    <ConfirmDialog
      title={`Ban ${users.length} ${users.length === 1 ? "user" : "users"}?`}
      description="Block sign-in and revoke access. Shared work, memberships, passwords and 2FA are kept."
      {...(ready.length > 0
        ? {
            confirmLabel: `Ban ${ready.length} ${ready.length === 1 ? "user" : "users"}`,
            onConfirm: () => mutation.mutate(ready),
          }
        : { confirmLabel: undefined, onConfirm: undefined })}
      destructive
      confirmDisabled={checking}
      pending={mutation.isPending}
      error={mutation.error ?? (failures || null)}
      status={status}
      onClose={onClose}
    >
      {!checking && skipped > 0 && (
        <p className="text-sm text-muted-foreground">
          {skipped} {skipped === 1 ? "user" : "users"} will be skipped.
        </p>
      )}
      {impacts.some((impact) => impact.isError) && (
        <Button
          variant="outline"
          disabled={checking || mutation.isPending}
          onClick={() => {
            for (const impact of impacts) if (impact.isError) void impact.refetch();
          }}
        >
          Retry checks
        </Button>
      )}
    </ConfirmDialog>
  );
}
