import type { TablesWrite } from "@substrate/contracts/tables/input";

import { useMutationState, useQueryClient, type Mutation } from "@tanstack/react-query";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { tableWriteKey } from "@/queries/tables/mutations";
import { toast } from "sonner";

export const checkboxKey = (rowId: string, columnId: string) => `checkbox:${rowId}:${columnId}`;
export const rowActionKey = (rowId: string) => `action:${rowId}`;

function gridKeys(mutation: Mutation) {
  // SAFETY: Only tableMutationOptions writes under this exact table key.
  const input = mutation.state.variables as TablesWrite;
  if (input.action !== "mutateRows") return [];
  return input.mutations.flatMap((change) => {
    if (change.action === "apply") return [rowActionKey(change.rowId)];
    if (change.action !== "update") return [];
    return Object.keys(change.set ?? {}).map((column) => checkboxKey(change.rowId, column));
  });
}

export function useGridActions(tableId: string) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const mutationKey = tableWriteKey(organizationId, tableId);
  const filters = { mutationKey, exact: true, status: "pending" as const };
  const pending = useMutationState({ filters, select: gridKeys });
  async function run(key: string, action: () => Promise<void>, fallback: string) {
    // A second click can arrive before the subscription renders the disabled control.
    if (client.isMutating({ ...filters, predicate: (write) => gridKeys(write).includes(key) }))
      return;
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof Error ? actionErrorMessage(error, fallback) : fallback);
    }
  }
  return { pending: new Set(pending.flat()), run };
}
