import type { RecordSidebarAction, RecordSidebarType } from "@substrate/contracts/record-sidebar";

import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "./keys";
import { recordSidebarGroups } from "./record-sidebar-order";
import { changeRecordSidebar, loadRecordSidebar } from "@/api/record-sidebar";
import { toast } from "sonner";

export function useRecordSidebar(
  organizationId: string,
  userId: string,
  entityType: RecordSidebarType,
  ids: string[],
) {
  const client = useQueryClient();
  const queryKey = queryKeys.recordSidebar(organizationId, userId, entityType);
  const sidebar = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadRecordSidebar({ data: { organizationId, entityType }, signal }),
    retry: false,
  });
  const changes = useMutationState({
    filters: { mutationKey: queryKey, exact: true, status: "pending" },
    // SAFETY: Only the RecordSidebarAction mutation below writes under this exact key.
    select: (mutation) => mutation.state.variables as RecordSidebarAction,
  });
  const write = useMutation({
    mutationKey: queryKey,
    scope: { id: `record-sidebar:${organizationId}:${userId}:${entityType}` },
    mutationFn: (action: RecordSidebarAction) =>
      changeRecordSidebar({ data: { organizationId, entityType, ...action } }),
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey });
      if (client.getQueryState(queryKey)) client.setQueryData(queryKey, result);
    },
    onError: (_error, action) => {
      if (action.action === "place" || action.action === "reorder")
        toast.error("Couldn’t save the sidebar order. Try again.");
      return client.invalidateQueries({ queryKey });
    },
  });
  return {
    sections: recordSidebarGroups(ids, sidebar.data, changes),
    error: sidebar.error,
    pending: changes.length > 0,
    place: (entityId: string, sectionId: string | null, afterEntityId: string | null) =>
      write.mutate({ action: "place", entityId, sectionId, afterEntityId }),
    reorder: (sectionIds: string[]) => write.mutate({ action: "reorder", sectionIds }),
    create: async (name: string, entityId?: string) => {
      await write.mutateAsync({ action: "create", name, entityId });
    },
    rename: async (sectionId: string, name: string) => {
      await write.mutateAsync({ action: "rename", sectionId, name });
    },
    remove: async (sectionId: string) => {
      await write.mutateAsync({ action: "delete", sectionId });
    },
  };
}
