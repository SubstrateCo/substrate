import { interactionKinds } from "@substrate/contracts/context/interactions";

import {
  defineObject,
  fieldCodec,
  nullableCodec,
  objectProjection,
  type FieldCodec,
  type ObjectField,
} from "../../objects";
import { workspaceContacts } from "../workspace";
import type { AnyColumn } from "drizzle-orm";
import { z } from "zod";

const date = fieldCodec(
  (value) => z.date().parse(value),
  (before, after) => before.getTime() === after.getTime(),
);

function attribute<Value, Selection extends AnyColumn>(
  key: string,
  select: Selection,
  codec: FieldCodec<Value>,
  protectedField = false,
) {
  return {
    owner: "interactions",
    label: key,
    type: select.dataType,
    cardinality: "one",
    operations: ["read", "write"],
    protected: protectedField,
    codec,
    binding: {
      key,
      partition: "interaction",
      events: key === "summary" ? "scalar" : undefined,
      select,
      read: (record) => codec.parse(record[key]),
    },
  } satisfies ObjectField<Value, Selection>;
}

function nativeField<Selection extends AnyColumn>(key: string, select: Selection) {
  return {
    owner: "interactions",
    label: key,
    type: select.dataType,
    cardinality: "one",
    operations: ["read"],
    protected: true,
    codec: fieldCodec((value) => value),
    binding: { key, partition: "native", select, read: (record) => record[key] },
  } satisfies ObjectField<unknown, Selection>;
}

export function interactionObject(organizationId: string, origin: string) {
  const { contactInteractions } = workspaceContacts(organizationId);
  const nativeEvent = origin !== "manual";
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "contact_interaction" },
    revision: 1,
    fields: {
      entityId: nativeField("entityId", contactInteractions.entityId),
      organizationId: nativeField("organizationId", contactInteractions.organizationId),
      entityType: nativeField("entityType", contactInteractions.entityType),
      summary: {
        ...attribute(
          "summary",
          contactInteractions.summary,
          fieldCodec((value) => z.string().trim().min(1).max(10000).parse(value)),
        ),
        type: "text",
      },
      kind: attribute(
        "kind",
        contactInteractions.kind,
        fieldCodec((value) => z.enum(interactionKinds).parse(value)),
        nativeEvent,
      ),
      occurredAt: attribute("occurredAt", contactInteractions.occurredAt, date, nativeEvent),
      endedAt: attribute("endedAt", contactInteractions.endedAt, nullableCodec(date), nativeEvent),
      origin: nativeField("origin", contactInteractions.origin),
      sourceKey: nativeField("sourceKey", contactInteractions.sourceKey),
      createdByActorEntityId: {
        ...nativeField("createdByActorEntityId", contactInteractions.createdByActorEntityId),
        reference: {
          target: { type: "entities", types: ["actor"] },
          inverse: "contact_interaction",
        },
      },
    },
  });
}

/** The existing internal record shape; public presenters still select their own keys. */
export function interactionRecordProjection(organizationId: string) {
  return objectProjection(interactionObject(organizationId, "manual"), [
    "entityId",
    "organizationId",
    "entityType",
    "kind",
    "occurredAt",
    "endedAt",
    "summary",
    "origin",
    "sourceKey",
    "createdByActorEntityId",
  ]);
}

export function interactionActivityProjection(organizationId: string) {
  return objectProjection(interactionObject(organizationId, "manual"), [
    "organizationId",
    "entityId",
    "kind",
    "origin",
    "occurredAt",
    "endedAt",
  ]);
}
