import type {
  FieldAvailability,
  FieldAvailabilityInput,
} from "@substrate/contracts/objects/availability";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { queryOptions, useQuery } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { isAccessFailure } from "@/api/access-failure";
import { loadFieldAvailability } from "@/api/objects";

type Scope = WorkspaceIdentity & FieldAvailabilityInput;
type Operation = FieldAvailability["fields"][number]["operations"][number];

export type FieldAvailabilityState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "error"; error: Error }
  | {
      status: "ready";
      data: FieldAvailability;
      supports: (id: string, operation?: Operation) => boolean;
    };

const families = {
  task: queryKeys.tasks,
  project: queryKeys.tasks,
  contact: queryKeys.contacts,
  company: queryKeys.contacts,
  contact_interaction: queryKeys.contactInteractions,
};

export function fieldAvailabilityOptions({
  userId,
  organizationId,
  objectKey,
  projectEntityId,
}: Scope) {
  return queryOptions<FieldAvailability | null>({
    queryKey: [
      ...families[objectKey](organizationId),
      "field-availability",
      userId,
      objectKey,
      projectEntityId ?? null,
    ],
    queryFn: ({ signal }) =>
      loadFieldAvailability({ data: { organizationId, objectKey, projectEntityId }, signal }),
    // A private access recheck must replace even the first in-flight request. Null carries no grants.
    initialData: null,
    initialDataUpdatedAt: 0,
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
  });
}

export function useFieldAvailability(scope: Scope, enabled = true): FieldAvailabilityState {
  const { data, error, fetchStatus } = useQuery({ ...fieldAvailabilityOptions(scope), enabled });
  if (!enabled) return { status: "unavailable" };
  if (error) return isAccessFailure(error) ? { status: "unavailable" } : { status: "error", error };
  if (!data || fetchStatus !== "idle") return { status: "loading" };
  return {
    status: "ready",
    data,
    supports: (id, operation = "read") =>
      data.fields.some((field) => field.id === id && field.operations.includes(operation)),
  };
}
