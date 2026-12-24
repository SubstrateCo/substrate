import type { RecordDetail } from "@substrate/contracts/realtime";

import { queryKeys } from "../keys";
import { type QueryTarget, searchTargets } from "../targets";
import { recordAspectKey, recordListKey } from "./keys";

/** Only the named record's aspects; detail changes also stale its visible labels. */
export function recordTargets(organizationId: string, record: RecordDetail): QueryTarget[] {
  const targets: QueryTarget[] = record.aspects.map((aspect) => {
    const target: QueryTarget = {
      queryKey: recordAspectKey(
        organizationId,
        record.entityType,
        record.entityId,
        aspect,
        record.location,
      ),
    };
    if (record.entityType === "calendar" && aspect === "detail") target.exact = true;
    return target;
  });
  const calendar = record.entityType === "calendar" || record.entityType === "calendar_event";
  if (calendar && record.aspects.includes("detail"))
    targets.push({ queryKey: [...queryKeys.calendar(organizationId), "interaction-sources"] });
  if (record.entityType === "company" && record.aspects.includes("related"))
    targets.push({
      queryKey: queryKeys.contactRecord(organizationId, "follow-ups", record.entityId),
    });
  if (
    record.entityType === "company" &&
    (record.aspects.includes("activity") || record.aspects.includes("related"))
  )
    targets.push({
      queryKey: queryKeys.contactRecord(organizationId, "timeline", record.entityId),
    });
  if (record.entityType === "task" && record.aspects.includes("detail"))
    targets.push({ queryKey: queryKeys.task(organizationId, record.entityId) });
  if (record.entityType === "file" && record.aspects.includes("detail"))
    targets.push({
      queryKey: [...queryKeys.fileLibrary(organizationId), "preview", record.entityId],
    });
  if (record.aspects.includes("count"))
    targets.push({ queryKey: recordListKey(organizationId, record.entityType, record.location) });
  if (record.aspects.includes("detail")) {
    const list: QueryTarget = {
      queryKey: recordListKey(organizationId, record.entityType, record.location),
    };
    targets.push(
      list,
      // The source owns the version and field visibility. Other records may show its values.
      { queryKey: [...queryKeys.related(organizationId, record.entityId), "relation-values"] },
      {
        queryKey: queryKeys.related(organizationId),
        withId: "relation-values",
        linksTo: [record.entityId],
      },
      { queryKey: queryKeys.messagePages(organizationId), linksTo: [record.entityId] },
      { queryKey: [...queryKeys.calendar(organizationId), "event"], linksTo: [record.entityId] },
      { queryKey: queryKeys.contacts(organizationId), linksTo: [record.entityId] },
      { queryKey: queryKeys.notificationGroupLists(organizationId) },
      { queryKey: queryKeys.notificationEvents(organizationId) },
      { queryKey: queryKeys.responsible(organizationId) },
    );
  }
  if (record.aspects.includes("detail") || record.aspects.includes("count"))
    targets.push(...searchTargets(organizationId));
  return targets;
}
