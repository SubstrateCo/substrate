import { defineObject, fieldCodec, objectProjection, type ObjectField } from "../../core/objects";
import { calendarHeader, eventHeader } from "./record";
import { calendarEvents, calendars } from "./schema";
import type { AnyColumn } from "drizzle-orm";

function nativeField<Selection extends AnyColumn>(key: string, select: Selection) {
  return {
    owner: "calendar",
    label: key,
    type: select.dataType,
    cardinality: "one",
    operations: ["read"],
    protected: true,
    codec: fieldCodec((value) => value),
    binding: {
      key,
      partition: "native",
      select,
      read: (record) => record[key],
    },
  } satisfies ObjectField<unknown, Selection>;
}

function changedField<Selection extends AnyColumn>(
  key: string,
  select: Selection,
  type: "text" | "datetime" | "select",
) {
  const field = nativeField(key, select);
  return { ...field, type, binding: { ...field.binding, events: "changed" as const } };
}

export function calendarObject(organizationId: string) {
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "calendar" },
    revision: 1,
    fields: {
      name: nativeField("name", calendarHeader.title),
      color: nativeField("color", calendars.color),
      timeZone: nativeField("timeZone", calendars.timeZone),
      recordsInteractions: nativeField("recordsInteractions", calendars.recordsInteractions),
      syncStatus: nativeField("syncStatus", calendars.syncStatus),
      ownerActorEntityId: {
        ...nativeField("ownerActorEntityId", calendars.ownerActorEntityId),
        reference: { target: { type: "entities", types: ["actor"] }, inverse: "calendar" },
      },
    },
  });
}

export function calendarEventObject(organizationId: string) {
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "calendar_event" },
    revision: 1,
    fields: {
      entityId: nativeField("entityId", calendarEvents.entityId),
      calendarEntityId: {
        ...nativeField("calendarEntityId", calendarEvents.calendarEntityId),
        reference: { target: { type: "entities", types: ["calendar"] }, inverse: "calendar_event" },
      },
      title: changedField("title", eventHeader.title, "text"),
      startsAt: changedField("startsAt", calendarEvents.startsAt, "datetime"),
      endsAt: changedField("endsAt", calendarEvents.endsAt, "datetime"),
      allDay: nativeField("allDay", calendarEvents.allDay),
      status: changedField("status", calendarEvents.status, "select"),
      kind: nativeField("kind", calendarEvents.kind),
      location: nativeField("location", calendarEvents.location),
      conferenceUrl: nativeField("conferenceUrl", calendarEvents.conferenceUrl),
      icalUid: nativeField("icalUid", calendarEvents.icalUid),
      description: nativeField("description", calendarEvents.description),
      htmlLink: nativeField("htmlLink", calendarEvents.htmlLink),
      visibility: nativeField("visibility", calendarEvents.visibility),
      timeZone: nativeField("timeZone", calendarEvents.timeZone),
      recurringEventId: nativeField("recurringEventId", calendarEvents.recurringEventId),
    },
  });
}

export function eventSummaryProjection(organizationId: string) {
  return objectProjection(calendarEventObject(organizationId), [
    "entityId",
    "calendarEntityId",
    "title",
    "startsAt",
    "endsAt",
    "allDay",
    "status",
    "kind",
    "location",
    "conferenceUrl",
    "icalUid",
  ]);
}
