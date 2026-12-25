import type { RecordDetail } from "@substrate/contracts/realtime";

import { queryKeys } from "../keys";
import { type QueryTarget, recordReferenceTargets, searchTargets } from "../targets";
import { recordAspectKey, recordListKey } from "./keys";

/** Only the named record's aspects; detail changes also stale its visible labels. */
export function recordTargets(organizationId: string, record: RecordDetail): QueryTarget[] {
  const { entityType, entityId, aspects, location } = record;
  const targets: QueryTarget[] = aspects.map((aspect) => {
    const queryKey = recordAspectKey(organizationId, entityType, entityId, aspect, location);
    return entityType === "calendar" && aspect === "detail"
      ? { queryKey, exact: true }
      : { queryKey };
  });
  if (entityType === "company") {
    if (aspects.includes("related"))
      targets.push({ queryKey: queryKeys.contactFollowUps(organizationId, entityId) });
    if (aspects.includes("activity") || aspects.includes("related"))
      targets.push({ queryKey: queryKeys.contactRecord(organizationId, "timeline", entityId) });
  }
  const detail = aspects.includes("detail");
  if (!detail && !aspects.includes("count")) return targets;

  if (detail) {
    if (entityType === "calendar" || entityType === "calendar_event")
      targets.push({ queryKey: [...queryKeys.calendar(organizationId), "interaction-sources"] });
    if (entityType === "task") targets.push({ queryKey: queryKeys.task(organizationId, entityId) });
    if (entityType === "file")
      targets.push({ queryKey: queryKeys.fileLibraryPreview(organizationId, entityId) });
  }
  targets.push({ queryKey: recordListKey(organizationId, entityType, location) });
  if (detail) {
    targets.push(
      // The source owns the version and field visibility. Other records may show its values.
      { queryKey: queryKeys.relationValues(organizationId, entityId) },
      {
        queryKey: queryKeys.related(organizationId),
        withId: "relation-values",
        linksTo: [entityId],
      },
      ...recordReferenceTargets(organizationId, [entityId]),
      { queryKey: [...queryKeys.calendar(organizationId), "event"], linksTo: [entityId] },
      { queryKey: queryKeys.contacts(organizationId), linksTo: [entityId] },
      { queryKey: queryKeys.notificationGroupLists(organizationId) },
      { queryKey: queryKeys.notificationEvents(organizationId) },
      { queryKey: queryKeys.responsible(organizationId) },
    );
  }
  targets.push(...searchTargets(organizationId));
  return targets;
}
