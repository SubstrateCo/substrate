import { ApiError } from "@substrate/contracts/http-result";
import type {
  FieldAvailabilityInput,
  FieldManagement,
} from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateTargets } from "../targets";
import { fieldAvailabilityPrefix } from "./keys";
import { fieldAvailabilityTargets } from "./targets";
import { isAccessFailure } from "@/api/access-failure";
import { changeFieldAvailability, loadFieldManagement } from "@/api/objects";

type Scope = WorkspaceIdentity & FieldAvailabilityInput;

export function fieldManagementOptions(scope: Scope) {
  const { organizationId, userId, objectKey, projectEntityId } = scope;
  return queryOptions<FieldManagement | null>({
    queryKey: [
      ...fieldAvailabilityPrefix({ organizationId, userId, objectKey }),
      projectEntityId?.toLowerCase() ?? null,
      "management",
    ],
    queryFn: ({ signal }) =>
      loadFieldManagement({ data: { organizationId, objectKey, projectEntityId }, signal }),
    initialData: null,
    initialDataUpdatedAt: 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useChangeFieldAvailability(scope: Scope) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ChangeObjectFieldAvailability) =>
      changeFieldAvailability({ data: { ...input, organizationId: scope.organizationId } }),
    onSuccess: () => invalidateTargets(client, fieldAvailabilityTargets(scope)),
    onError: (error) => {
      if (isAccessFailure(error) || (error instanceof ApiError && error.status === 409))
        return client.invalidateQueries({ queryKey: fieldManagementOptions(scope).queryKey });
    },
  });
}
