import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getOwnedDeals } from "@/api/crm/requests";
import { getAssignedTasks } from "@/api/tasks/requests";

// Responsible keys refresh whenever a record's details change, such as its status or due date.
export const assignedTasksOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.responsible(organizationId), "tasks"],
    queryFn: ({ signal }) => getAssignedTasks({ data: { organizationId }, signal }),
    retry: false,
  });

export const ownedDealsOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.responsible(organizationId), "deals"],
    queryFn: ({ signal }) => getOwnedDeals({ data: { organizationId }, signal }),
    retry: false,
  });
