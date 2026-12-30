import {
  contactDetailActions,
  type McpInput,
  type RecordBatchReturning,
} from "@substrate/contracts/agent-tools/tools";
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
import { writeThenReadBatch } from "../record-batch";
import { withRecordExtensions } from "../record-extensions";
import { linkSummary } from "../records/links";
import type { z } from "zod";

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

type ContactCreate = McpInput<"create_contacts">["records"][number];
type CompanyCreate = McpInput<"create_companies">["records"][number];

/** Keep the last write for each ID, then fill in any missing details after the batch. */
export function writeCustomerBatch<
  Input extends ContactCreate | CompanyCreate | { recordId: string },
  Result extends { record: { entityId: string } },
  Detail,
>(
  items: readonly Input[],
  returning: RecordBatchReturning,
  write: (item: Input) => Promise<Result>,
  read: (result: Result, item: Input, recordId: string) => Promise<Detail>,
) {
  const written = new Map<string, Result>();
  return writeThenReadBatch(
    items,
    async (item) => {
      const result = await write(item);
      const id = "recordId" in item ? item.recordId : result.record.entityId;
      written.set(id, result);
      return id;
    },
    (id, item) => read(written.get(id)!, item, id),
    returning,
  );
}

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
  const createContact = withRecordExtensions(
    context,
    "contact",
    async (input: ContactCreate & { requestId: string }) => {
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
      const identifier = {
        organizationId: context.scope.organizationId,
        action: "addIdentifier" as const,
        contactEntityId: created.entityId,
        isPrimary: true,
      };
      if (email) await contacts.mutateContactDetail({ ...identifier, type: "email", value: email });
      if (phone)
        await contacts.mutateContactDetail({
          ...identifier,
          type: "phone",
          value: phone,
          countryCode: phoneCountryCode,
        });
      if (companyEntityId)
        await contacts.setAffiliation({
          contactEntityId: created.entityId,
          companyEntityId,
          title: title ?? "",
          isPrimary: true,
        });
      return { record: created };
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
      return { record: { entityId } };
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
    async create({ requestId, records, returning }: McpInput<"create_contacts">) {
      return writeCustomerBatch(
        records,
        returning,
        (record) => createContact({ ...record, requestId }),
        async (result, input, recordId) => {
          if (input.sourceMessageId)
            return {
              ...result,
              record: { entityId: recordId, ...(await contacts.getContact(recordId)) },
            };
          if (!input.email && !input.phone && !input.companyEntityId) return result;
          const { identifiers, affiliations } = await contacts.getContact(recordId);
          return { ...result, record: { ...result.record, identifiers, affiliations } };
        },
      );
    },
    async update({ updates, returning }: McpInput<"update_contacts">) {
      return writeCustomerBatch(
        updates,
        returning,
        ({ recordId, changes }) => updateContact({ entityId: recordId, ...changes }),
        async (result, { changes }, recordId) => {
          if (!changes.details && !changes.affiliations) return result;
          const updated = await contacts.getContact(recordId);
          return {
            ...result,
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
    },
  };
}
