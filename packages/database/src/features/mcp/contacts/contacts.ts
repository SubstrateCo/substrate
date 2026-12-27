import { contactDetailActions, mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import {
  contactFields,
  contactWrite,
  type ContactWrite,
} from "@substrate/contracts/contacts/input";
import type { JsonValue } from "@substrate/contracts/harness-runtime";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { createContactFromMessageInContext } from "../../contacts/from-message";
import { contactApplicationRepository } from "../../contacts/repository";
import { supplied } from "../formatting";
import { afterEntityCursor, pageAfterEntity } from "../pagination";
import { runRecordBatch } from "../record-batch";
import { withRecordExtensions } from "../record-extensions";
import { linkSummary } from "../records/links";
import { z } from "zod";

function requireDialable(value: string, countryCode: string | undefined) {
  if (!countryCode && !value.trim().startsWith("+"))
    throw new ValidationError(
      "This phone number has no country. Set the two-letter country code, such as US, or write the number with its + country prefix.",
    );
}

/** Parses tool input with a form's own schema and names each field to correct. */
export function form<T>(
  schema: z.ZodType<T>,
  value: { [field: string]: JsonValue | undefined },
): T {
  const parsed = schema.safeParse(supplied(value));
  if (parsed.success) return parsed.data;
  throw new ValidationError(
    parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      .join("; ")
      .slice(0, 1000),
  );
}

/** Pages an entity-ID-ordered MCP list with a cursor bound to the tool and its filters. */
export async function pageEntityList<
  I extends { cursor?: string; query?: string; limit?: number },
  T,
>(
  context: RepositoryContext,
  tool: string,
  { cursor, query, ...input }: I,
  read: (
    page: Omit<I, "cursor" | "query"> & {
      search: string | undefined;
      afterEntityId: string | undefined;
      limit: number;
    },
  ) => Promise<T[]>,
  entityId: (row: T) => string,
) {
  const limit = input.limit ?? 25;
  const position = afterEntityCursor(context, tool, { ...input, query, cursor });
  const page = await pageAfterEntity(
    limit,
    (take) => read({ ...input, search: query, afterEntityId: position.value, limit: take }),
    async (last) =>
      (await read({ ...input, search: query, afterEntityId: last, limit: 1 })).length > 0,
    entityId,
  );
  return { items: page.items, nextCursor: position.next(page.next) };
}

const contactExtras = z.object(
  mcpTools.create_contacts.input.shape.records.element.pick({
    email: true,
    phone: true,
    phoneCountryCode: true,
    companyEntityId: true,
    title: true,
  }).shape,
);

type DetailChange = Parameters<
  ReturnType<typeof contactApplicationRepository>["mutateContactDetail"]
>[0];

function isDetailChange(change: ContactWrite): change is ContactWrite & DetailChange {
  return contactDetailActions.some((action) => action === change.action);
}

export function mcpContactTools(context: RepositoryContext, identity: SessionIdentity) {
  const contacts = contactApplicationRepository(context);
  const changeContactDetail = async (input: { [field: string]: JsonValue | undefined }) => {
    const change = form(contactWrite, {
      ...input,
      organizationId: context.scope.organizationId,
    });
    if (
      (change.action === "addIdentifier" || change.action === "updateIdentifier") &&
      change.type === "phone"
    )
      requireDialable(change.value, change.countryCode);
    if (!isDetailChange(change)) throw new ValidationError("Use a contact detail action.");
    await contacts.mutateContactDetail(change);
  };
  const addContactDetails = async (
    contactEntityId: string,
    { email, phone, phoneCountryCode, companyEntityId, title }: z.output<typeof contactExtras>,
  ) => {
    const detail = { organizationId: context.scope.organizationId, isPrimary: true };
    if (email)
      await contacts.mutateContactDetail({
        ...detail,
        action: "addIdentifier",
        contactEntityId,
        type: "email",
        value: email,
      });
    if (phone)
      await contacts.mutateContactDetail({
        ...detail,
        action: "addIdentifier",
        contactEntityId,
        type: "phone",
        value: phone,
        countryCode: phoneCountryCode,
      });
    if (companyEntityId)
      await contacts.setAffiliation({
        contactEntityId,
        companyEntityId,
        title: title ?? "",
        isPrimary: true,
      });
  };
  const createContact = withRecordExtensions(
    context,
    "contact",
    async (input: McpInput<"create_contacts">["records"][number] & { requestId: string }) => {
      const { email, phone, phoneCountryCode, companyEntityId, title, ...named } = input;
      const { sourceMessageId, associate, requestId, ...fields } = named;
      if (phone) requireDialable(phone, phoneCountryCode);
      const created = sourceMessageId
        ? await createContactFromMessageInContext(context, identity, {
            organizationId: context.scope.organizationId,
            kind: "contact",
            messageId: sourceMessageId,
            requestId,
            associate,
            // Asking for this contact is the owner's approval of its fields for every reader.
            consentToRecordAudience: true,
            fields: form(contactFields.strict(), fields),
          })
        : await contacts.createContact(fields);
      const contactEntityId = created.entityId;
      await addContactDetails(contactEntityId, {
        email,
        phone,
        phoneCountryCode,
        companyEntityId,
        title,
      });
      if (sourceMessageId)
        return {
          record: { entityId: contactEntityId, ...(await contacts.getContact(contactEntityId)) },
        };
      if (!email && !phone && !companyEntityId) return { record: created };
      const { identifiers, affiliations } = await contacts.getContact(contactEntityId);
      return { record: { ...created, identifiers, affiliations } };
    },
  );
  const updateContact = withRecordExtensions(
    context,
    "contact",
    async ({
      entityId,
      details,
      affiliations,
      ...changes
    }: McpInput<"update_contacts">["updates"][number]["changes"] & {
      entityId: string;
    }) => {
      if (!details && !affiliations)
        return { record: await contacts.updateContact(entityId, changes) };
      if (Object.keys(supplied(changes)).length) await contacts.updateContact(entityId, changes);
      for (const detail of details ?? [])
        await changeContactDetail({ ...detail, contactEntityId: entityId });
      for (const affiliation of affiliations ?? []) {
        if (affiliation.action === "setAffiliation") {
          const { action: _action, ...fields } = affiliation;
          await contacts.setAffiliation({ ...fields, contactEntityId: entityId });
        } else {
          await contacts.removeAffiliation(entityId, affiliation.companyEntityId);
        }
      }
      const updated = await contacts.getContact(entityId);
      return {
        record: {
          ...updated.profile,
          identifiers: updated.identifiers,
          addresses: updated.addresses,
          urls: updated.urls,
          affiliations: updated.affiliations,
        },
      };
    },
  );
  return {
    async list({ email, phone, countryCode, cursor, query, ...input }: McpInput<"list_contacts">) {
      if (email || phone) {
        if (email && phone) throw new ValidationError("Search by email or by phone, not both.");
        const rows = await contacts.findByIdentifier({
          type: email ? "email" : "phone",
          value: (email ?? phone)!,
          countryCode,
        });
        return {
          items: rows.map(({ entityId, displayName }) => ({ contact: { entityId, displayName } })),
          nextCursor: null,
        };
      }
      return pageEntityList(
        context,
        "list_contacts",
        { ...input, query, cursor },
        (page) => contacts.listContacts(page),
        (row) => row.contact.entityId,
      );
    },
    async get(input: { entityId: string }) {
      const record = await contacts.getContact(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    create: ({ requestId, records }: McpInput<"create_contacts">) =>
      runRecordBatch(
        records,
        (record) => createContact({ ...record, requestId }),
        (detail) => detail.record.entityId,
      ),
    update: ({ updates }: McpInput<"update_contacts">) =>
      runRecordBatch(
        updates,
        ({ recordId, changes }) => updateContact({ entityId: recordId, ...changes }),
        (detail) => detail.record.entityId,
      ),
    async changeDetail(input: McpInput<"change_contact_detail">) {
      await changeContactDetail(input);
      return { record: await contacts.getContact(input.contactEntityId) };
    },
  };
}
