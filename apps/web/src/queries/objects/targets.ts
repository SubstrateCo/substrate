import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { queryKeys } from "../keys";
import { recordListKey } from "../records/keys";
import { searchTargets, type QueryTarget } from "../targets";
import { fieldAvailabilityPrefix } from "./keys";

export function fieldAvailabilityTargets(
  scope: WorkspaceIdentity & FieldAvailabilityInput,
): QueryTarget[] {
  const { organizationId, objectKey } = scope;
  const projectEntityId = scope.projectEntityId?.toLowerCase();
  const prefix = fieldAvailabilityPrefix(scope);
  const targets: QueryTarget[] = [
    { queryKey: projectEntityId ? [...prefix, projectEntityId] : prefix },
    // Extension references can also disappear from the opposite end of a link.
    { queryKey: queryKeys.related(organizationId) },
  ];
  if (!projectEntityId) targets.push(...searchTargets(organizationId));
  switch (objectKey) {
    case "task":
      // Native due dates affect the account count and assigned list. Project fields cannot.
      if (!projectEntityId)
        targets.push(
          { queryKey: queryKeys.attention(scope.userId), exact: true },
          { queryKey: [...queryKeys.responsible(organizationId), "tasks"] },
        );
      targets.push(
        { queryKey: queryKeys.attentionFocus(scope.userId, organizationId) },
        { queryKey: queryKeys.taskConfiguration(organizationId, projectEntityId) },
        { queryKey: [...queryKeys.contactRecords(organizationId), "follow-ups"] },
      );
      for (const kind of ["project", "archived-tasks", "project-task", "inspector"])
        targets.push({
          queryKey: [...queryKeys.tasks(organizationId), kind],
          withId: projectEntityId,
        });
      break;
    case "project":
      targets.push(
        { queryKey: queryKeys.projects(organizationId) },
        { queryKey: queryKeys.projectDetails(organizationId) },
      );
      break;
    case "contact":
    case "company":
      targets.push(
        { queryKey: recordListKey(organizationId, objectKey) },
        {
          queryKey: [
            ...queryKeys.contacts(organizationId),
            objectKey === "contact" ? "record" : "company",
          ],
        },
      );
      break;
    case "contact_interaction":
      // Contact histories are keyed directly by contact ID. Catalogs are scoped above.
      targets.push({
        queryKey: queryKeys.contactInteractions(organizationId),
        exceptChild: "field-availability",
      });
      break;
  }
  return targets;
}
