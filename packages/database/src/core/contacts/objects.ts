import { companyFields } from "@substrate/contracts/contacts/input";

import { defineObject, fieldCodec, objectProjection, scalarFieldBinding } from "../objects";
import { fieldActive } from "../objects/availability";
import { parseInput } from "../validation";
import { contactProfileInput } from "./inputs";
import { companyHeader, contactHeader } from "./record";
import { workspaceContacts } from "./workspace";
import { sql, type AnyColumn } from "drizzle-orm";
import type { z } from "zod";

function textField<Schema extends z.ZodType, Column extends AnyColumn>(
  id: string,
  column: Column,
  schema: Schema,
  partition: "header" | "domain",
) {
  // SAFETY: parseInput validates unknown input with this exact schema before returning its output.
  const codec = fieldCodec((value) => parseInput(schema, value as z.input<Schema>));
  return {
    owner: "contacts",
    label: id,
    type: "text",
    cardinality: "one",
    operations: ["read", "write", "filter", "sort"],
    operators: ["eq", "neq", "contains", "is_empty", "is_not_empty"],
    codec,
    binding: {
      events: "scalar",
      ...scalarFieldBinding({
        key: `contacts.${partition}.${id}`,
        partition,
        select: column,
        // SAFETY: Native projections expose this typed column under id; reads must not normalize stored data.
        read: (record) => record[id] as z.output<Schema>,
        type: "text",
        codec,
      }),
    },
  } as const;
}

export function companyObject(organizationId: string) {
  const { companies } = workspaceContacts(organizationId);
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "company" },
    revision: 1,
    primaryFieldId: "name",
    fields: {
      name: {
        ...textField("name", companyHeader.title, companyFields.shape.name, "header"),
        title: (value: string) => value,
      },
      website: textField("website", companies.website, companyFields.shape.website, "domain"),
      domain: textField("domain", companies.domain, companyFields.shape.domain, "domain"),
      summary: textField("summary", companies.summary, companyFields.shape.summary, "domain"),
    },
  });
}

export function companyProjections(organizationId: string) {
  const { companies } = workspaceContacts(organizationId);
  const definition = companyObject(organizationId);
  const domain = sql<
    string | null
  >`case when ${fieldActive(organizationId, "company", "domain")} then ${companies.domain} end`;
  const website = sql<
    string | null
  >`case when ${fieldActive(organizationId, "company", "website")} then ${companies.website} end`;
  const summary = sql<string>`case when ${fieldActive(organizationId, "company", "summary")} then ${companies.summary} else '' end`;
  return {
    full: {
      entityId: companies.entityId,
      organizationId: companies.organizationId,
      entityType: companies.entityType,
      ...objectProjection(definition, ["name"]),
      website,
      domain,
      summary,
      archivedAt: companyHeader.archivedAt,
    },
    picker: {
      entityId: companies.entityId,
      ...objectProjection(definition, ["name"]),
      domain,
      archivedAt: companyHeader.archivedAt,
    },
  };
}

export function contactObject(organizationId: string) {
  const { contacts } = workspaceContacts(organizationId);
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "contact" },
    revision: 1,
    primaryFieldId: "displayName",
    fields: {
      displayName: {
        ...textField(
          "displayName",
          contactHeader.title,
          contactProfileInput.shape.displayName,
          "header",
        ),
        title: (value: string) => value,
      },
      givenName: textField(
        "givenName",
        contacts.givenName,
        contactProfileInput.shape.givenName,
        "domain",
      ),
      middleName: textField(
        "middleName",
        contacts.middleName,
        contactProfileInput.shape.middleName,
        "domain",
      ),
      familyName: textField(
        "familyName",
        contacts.familyName,
        contactProfileInput.shape.familyName,
        "domain",
      ),
      namePrefix: textField(
        "namePrefix",
        contacts.namePrefix,
        contactProfileInput.shape.namePrefix,
        "domain",
      ),
      nameSuffix: textField(
        "nameSuffix",
        contacts.nameSuffix,
        contactProfileInput.shape.nameSuffix,
        "domain",
      ),
      nickname: textField(
        "nickname",
        contacts.nickname,
        contactProfileInput.shape.nickname,
        "domain",
      ),
      notes: textField("notes", contacts.notes, contactProfileInput.shape.notes, "domain"),
    },
  });
}

export function contactProjections(organizationId: string) {
  const { contacts } = workspaceContacts(organizationId);
  const definition = contactObject(organizationId);
  const notes = sql<
    string | null
  >`case when ${fieldActive(organizationId, "contact", "notes")} then ${contacts.notes} end`;
  return {
    full: {
      entityId: contacts.entityId,
      organizationId: contacts.organizationId,
      entityType: contacts.entityType,
      ...objectProjection(definition, [
        "displayName",
        "givenName",
        "middleName",
        "familyName",
        "namePrefix",
        "nameSuffix",
        "nickname",
      ]),
      notes,
      archivedAt: contactHeader.archivedAt,
    },
    picker: {
      entityId: contacts.entityId,
      ...objectProjection(definition, ["displayName", "givenName", "familyName"]),
      notes,
    },
  };
}
