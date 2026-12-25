import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import type {
  CreateRelationFieldInput,
  PatchRelationsInput,
  ReadRelationsInput,
  SearchRelationPeopleInput,
} from "@substrate/contracts/objects/relations";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createObjectsService(deps: { publish: CommittedPublisher }) {
  const mutate = committedMutation(deps.publish);
  return {
    searchRelationPeople: (scope: WorkspaceScope, input: SearchRelationPeopleInput) =>
      serviceResult(() => scope.repositories.relations.people(input)),
    createRelationField: (scope: WorkspaceScope, input: CreateRelationFieldInput) =>
      mutate(() => scope.repositories.relations.create(input)),
    readRelations: (scope: WorkspaceScope, input: ReadRelationsInput) =>
      serviceResult(() => scope.repositories.relations.get(input)),
    patchRelations: (scope: WorkspaceScope, input: PatchRelationsInput) =>
      mutate(() => scope.repositories.relations.patch(input)),
    fieldAvailability: (scope: WorkspaceScope, input: FieldAvailabilityInput) =>
      serviceResult(() => scope.repositories.fieldAvailability(input)),
    fieldManagement: (scope: WorkspaceScope, input: FieldAvailabilityInput) =>
      serviceResult(() => scope.repositories.fieldManagement.get(input)),
    changeField: (scope: WorkspaceScope, input: ChangeObjectFieldAvailability) =>
      mutate(() => scope.repositories.fieldManagement.change(input)),
  };
}
export type ObjectsService = ReturnType<typeof createObjectsService>;
