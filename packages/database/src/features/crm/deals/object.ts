import { dealFields } from "@substrate/contracts/crm/input";

import { headerAlias, headerOn } from "../../../core/entities/header";
import {
  defineObject,
  fieldCodec,
  objectProjection,
  prepareObjectPatch,
  type FieldCodec,
  type ObjectField,
} from "../../../core/objects";
import { crmDealContacts, crmDeals } from "../schema";
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { z } from "zod";

export const dealHeader = headerAlias("deal_header");
export const dealHeaderOn = headerOn(dealHeader, crmDeals);

function field<Value, Selection extends AnyColumn | SQL>(
  id: string,
  select: Selection,
  codec: FieldCodec<Value>,
  partition = "deal",
  protectedField = true,
  type = "text",
) {
  let events: ObjectField["binding"]["events"];
  if (partition === "relations") events = "changed";
  else if (!protectedField && type !== "money") events = "scalar";
  return {
    owner: "crm",
    label: id,
    type,
    cardinality: "one" as const,
    operations: protectedField ? (["read"] as const) : (["read", "write"] as const),
    protected: protectedField,
    codec,
    binding: {
      key: `crm.deal.${id}`,
      partition,
      events,
      select,
      read: (record) => codec.parse(record[id]),
    },
  } satisfies ObjectField<Value, Selection>;
}

function moneyKey(amount: string | null) {
  if (amount === null) return null;
  const [whole = "0", fraction = ""] = amount.split(".");
  return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
}

const inputs = dealFields.shape;
const text = fieldCodec((value) => z.string().parse(value));
const uuid = fieldCodec((value) => z.uuid().parse(value));
const timestamp = fieldCodec((value) => z.date().nullable().parse(value));
const money = fieldCodec(
  (value) => inputs.amount.parse(value),
  (before, after) => moneyKey(before) === moneyKey(after),
);
// The owner is mandatory for deals, unlike other entity headers.
const owner = sql<string>`${dealHeader.responsibleActorEntityId}`.mapWith(
  dealHeader.responsibleActorEntityId,
);

export function dealObject(organizationId: string) {
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "deal" },
    revision: 1,
    primaryFieldId: "title",
    fields: {
      entityId: field("entityId", crmDeals.entityId, uuid),
      organizationId: field("organizationId", crmDeals.organizationId, text),
      entityType: field("entityType", crmDeals.entityType, text),
      companyEntityId: {
        ...field(
          "companyEntityId",
          crmDeals.companyEntityId,
          fieldCodec((value) => inputs.companyEntityId.parse(value)),
          "relations",
          true,
          "record",
        ),
        reference: { target: { type: "entities", types: ["company"] }, inverse: "deal" },
      },
      contactEntityIds: {
        ...field(
          "contactEntityIds",
          sql<string[]>`coalesce((
            SELECT array_agg(${crmDealContacts.contactEntityId} ORDER BY ${crmDealContacts.contactEntityId})
            FROM ${crmDealContacts}
            WHERE ${crmDealContacts.organizationId} = ${crmDeals.organizationId}
              AND ${crmDealContacts.dealEntityId} = ${crmDeals.entityId}
          ), ARRAY[]::uuid[])`,
          fieldCodec((value) => inputs.contactEntityIds.parse(value)),
          "relations",
          true,
          "record",
        ),
        cardinality: "many",
        reference: { target: { type: "entities", types: ["contact"] }, inverse: "deal" },
      },
      stageId: field("stageId", crmDeals.stageId, uuid, "transition", true, "record"),
      outcome: field("outcome", crmDeals.outcome, text, "transition"),
      amount: field("amount", crmDeals.amount, money, "deal", false, "money"),
      currency: field(
        "currency",
        crmDeals.currency,
        fieldCodec((value) => inputs.currency.parse(value)),
        "deal",
        false,
      ),
      expectedCloseDate: field(
        "expectedCloseDate",
        crmDeals.expectedCloseDate,
        fieldCodec((value) => inputs.expectedCloseDate.parse(value)),
        "deal",
        false,
        "date",
      ),
      closedAt: field("closedAt", crmDeals.closedAt, timestamp, "transition", true, "datetime"),
      summary: field(
        "summary",
        crmDeals.summary,
        fieldCodec((value) => inputs.summary.parse(value)),
        "deal",
        false,
      ),
      lostReason: field(
        "lostReason",
        crmDeals.lostReason,
        fieldCodec((value) => z.string().nullable().parse(value)),
        "transition",
      ),
      version: field(
        "version",
        crmDeals.version,
        fieldCodec((value) => z.number().int().positive().parse(value)),
        "deal",
        true,
        "number",
      ),
      title: {
        ...field(
          "title",
          dealHeader.title,
          fieldCodec((value) => inputs.title.parse(value)),
          "header",
          false,
        ),
        title: (value: string) => value,
      },
      ownerActorEntityId: field("ownerActorEntityId", owner, uuid, "owner", true, "record"),
      archivedAt: field(
        "archivedAt",
        dealHeader.archivedAt,
        timestamp,
        "archive",
        true,
        "datetime",
      ),
    },
  });
}

export const dealProjectionFields = {
  full: [
    "entityId",
    "organizationId",
    "entityType",
    "companyEntityId",
    "stageId",
    "outcome",
    "amount",
    "currency",
    "expectedCloseDate",
    "closedAt",
    "summary",
    "lostReason",
    "version",
    "title",
    "ownerActorEntityId",
    "archivedAt",
  ],
  list: ["entityId", "title", "stageId", "outcome", "amount", "currency", "expectedCloseDate"],
  board: ["entityId", "title", "stageId", "amount", "currency"],
  owned: ["entityId", "title", "amount", "currency", "expectedCloseDate"],
} as const;

export function dealProjection<Key extends keyof typeof dealProjectionFields>(
  organizationId: string,
  projection: Key,
) {
  return objectProjection(dealObject(organizationId), dealProjectionFields[projection]);
}

/** Only descriptive fields use generic writes. Relations and lifecycle remain native commands. */
export function planDealScalars(
  organizationId: string,
  before: Pick<
    z.output<typeof dealFields>,
    "title" | "amount" | "currency" | "expectedCloseDate" | "summary"
  >,
  input: z.output<typeof dealFields>,
) {
  const definition = dealObject(organizationId);
  const editable = defineObject({
    ...definition,
    primaryFieldId: "title",
    fields: {
      title: definition.fields.title,
      amount: definition.fields.amount,
      currency: definition.fields.currency,
      expectedCloseDate: definition.fields.expectedCloseDate,
      summary: definition.fields.summary,
    },
  });
  const { title, amount, currency, expectedCloseDate, summary } = input;
  return prepareObjectPatch(
    editable,
    {
      title: before.title,
      amount: before.amount,
      currency: before.currency,
      expectedCloseDate: before.expectedCloseDate,
      summary: before.summary,
    },
    { title, amount, currency, expectedCloseDate, summary },
  );
}
