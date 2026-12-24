import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import type {
  CreateRelationFieldInput,
  PatchRelationsInput,
  ReadRelationsInput,
  SearchRelationPeopleInput,
} from "@substrate/contracts/objects/relations";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createObjectsService(deps: { publish: CommittedPublisher }) {
  return {
    searchRelationPeople: (scope: WorkspaceScope, input: SearchRelationPeopleInput) =>
      serviceResult(() => scope.repositories.relations.people(input)),
    createRelationField: (scope: WorkspaceScope, input: CreateRelationFieldInput) =>
      serviceResult(async () => deps.publish(await scope.repositories.relations.create(input))),
    readRelations: (scope: WorkspaceScope, input: ReadRelationsInput) =>
      serviceResult(() => scope.repositories.relations.get(input)),
    patchRelations: (scope: WorkspaceScope, input: PatchRelationsInput) =>
      serviceResult(async () => deps.publish(await scope.repositories.relations.patch(input))),
    fieldAvailability: (scope: WorkspaceScope, input: FieldAvailabilityInput) =>
      serviceResult(() => scope.repositories.fieldAvailability(input)),
    fieldManagement: (scope: WorkspaceScope, input: FieldAvailabilityInput) =>
      serviceResult(() => scope.repositories.fieldManagement.get(input)),
    changeField: (scope: WorkspaceScope, input: ChangeObjectFieldAvailability) =>
      serviceResult(async () =>
        deps.publish(await scope.repositories.fieldManagement.change(input)),
      ),
  };
}
export type ObjectsService = ReturnType<typeof createObjectsService>;
