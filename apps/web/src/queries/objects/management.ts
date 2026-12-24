import { ApiError } from "@substrate/contracts/http-result";
import type {
  FieldAvailabilityInput,
  FieldManagement,
} from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import type { CreateRelationFieldInput } from "@substrate/contracts/objects/relations";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateTargets } from "../targets";
import { fieldAvailabilityPrefix } from "./keys";
import { fieldAvailabilityTargets } from "./targets";
import { isAccessFailure } from "@/api/access-failure";
import { changeFieldAvailability, createWorkspaceField, loadFieldManagement } from "@/api/objects";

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

function useFieldMutationRefresh(scope: Scope) {
  const client = useQueryClient();
  return {
    onSuccess: () => invalidateTargets(client, fieldAvailabilityTargets(scope)),
    onError: (error: Error) => {
      if (isAccessFailure(error) || (error instanceof ApiError && error.status === 409))
        return client.invalidateQueries({ queryKey: fieldManagementOptions(scope).queryKey });
    },
  };
}

export function useChangeFieldAvailability(scope: Scope) {
  const refresh = useFieldMutationRefresh(scope);
  return useMutation({
    mutationFn: (input: ChangeObjectFieldAvailability) =>
      changeFieldAvailability({ data: { ...input, organizationId: scope.organizationId } }),
    ...refresh,
  });
}

export function useCreateWorkspaceField(
  scope: WorkspaceIdentity & Pick<FieldAvailabilityInput, "objectKey">,
) {
  const refresh = useFieldMutationRefresh(scope);
  const { organizationId, objectKey } = scope;
  return useMutation({
    mutationFn: (input: Omit<CreateRelationFieldInput, "objectKey">) =>
      createWorkspaceField({ data: { organizationId, objectKey, ...input } }),
    ...refresh,
  });
}
