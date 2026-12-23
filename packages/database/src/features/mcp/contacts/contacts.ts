import { contactDetailActions, mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import {
  contactFields,
  contactWrite,
  type ContactWrite,
} from "@substrate/contracts/contacts/input";
import type { JsonValue } from "@substrate/contracts/harness-runtime";
import { utcTimestamp } from "@substrate/contracts/timestamps";

import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { createContactFromMessageInContext } from "../../contacts/from-message";
import { contactRecordsRepository } from "../../contacts/records";
import { contactApplicationRepository } from "../../contacts/repository";
import { contextContactInteractionRepository } from "../../context/interactions/contact-interactions";
import { presentInteractions } from "../../context/interactions/present";
import { afterEntityCursor, jsonCursor, pageAfterEntity } from "../pagination";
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
  const given = Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  );
  const parsed = schema.safeParse(given);
  if (parsed.success) return parsed.data;
  throw new ValidationError(
    parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      .join("; ")
      .slice(0, 1000),
  );
}

export const contactExtras = z.object(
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

const interactionCursor = z.strictObject({ occurredAt: utcTimestamp, entityId: z.uuid() });
type InteractionPosition = ReturnType<
  typeof jsonCursor<z.output<typeof interactionCursor>, { cursor?: string }>
>;

export function mcpContactTools(context: RepositoryContext, identity: SessionIdentity) {
  const contacts = contactApplicationRepository(context);
  const interactions = contextContactInteractionRepository(context);
  /** Interactions across the workspace, newest first. */
  async function searchInteractions(
    input: Omit<McpInput<"list_interactions">, "cursor">,
    position: InteractionPosition,
  ) {
    const until = input.until ?? new Date().toISOString();
    const from = input.from ?? new Date(Date.parse(until) - 86_400_000).toISOString();
    const page = await interactions.workspaceTimeline({
      organizationId: context.scope.organizationId,
      from,
      until,
      timeZone: "UTC",
      allTime: input.from ? undefined : "true",
      contactEntityId: input.contactEntityId,
      companyEntityId: input.companyEntityId,
      kind: input.kind,
      origin: input.origin,
      search: input.search,
      beforeOccurredAt: position.value?.occurredAt,
      beforeEntityId: position.value?.entityId,
    });
    return {
      items: page.items,
      nextCursor: position.next(
        page.nextCursor && {
          occurredAt: page.nextCursor.beforeOccurredAt,
          entityId: page.nextCursor.beforeEntityId,
        },
      ),
    };
  }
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
      ...changes
    }: McpInput<"update_contacts">["updates"][number]["changes"] & {
      entityId: string;
    }) => ({ record: await contacts.updateContact(entityId, changes) }),
  );
  return {
    addContactDetails,
    async list({ email, phone, countryCode, cursor, ...input }: McpInput<"list_contacts">) {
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
      const limit = input.limit ?? 25;
      const position = afterEntityCursor(context, "list_contacts", { ...input, cursor });
      const page = await pageAfterEntity(
        limit,
        (take) => contacts.listContacts({ ...input, afterEntityId: position.value, limit: take }),
        async (last) =>
          (await contacts.listContacts({ ...input, afterEntityId: last, limit: 1 })).length > 0,
        (row) => row.contact.entityId,
      );
      return { items: page.items, nextCursor: position.next(page.next) };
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
      return { record: await contacts.getContact(input.contactEntityId) };
    },
    async listInteractions({ cursor, ...input }: McpInput<"list_interactions">) {
      const position = jsonCursor(
        context.scope,
        "list_interactions",
        { ...input, cursor },
        interactionCursor,
      );
      const { entityId } = input;
      if (!entityId) return searchInteractions(input, position);
      const searchFilters = [input.from, input.contactEntityId, input.companyEntityId, input.kind];
      if (searchFilters.some(Boolean))
        throw new ValidationError(
          "With entityId, leave out from, until, contactEntityId, companyEntityId and kind. Leave entityId out to search with them.",
        );
      const access = await context.requireAccess(entityId, "view");
      const { entity } = access;
      const page = async (limit: number, before?: { occurredAt: string; entityId: string }) =>
        entity.entityType === "contact"
          ? presentInteractions(
              context,
              await contactInteractionRepository(context).listForContact(
                entityId,
                {
                  limit,
                  before: before && {
                    occurredAt: new Date(before.occurredAt),
                    entityId: before.entityId,
                  },
                },
                access,
              ),
            )
          : contactRecordsRepository(context).timeline(entityId, {
              limit,
              beforeOccurredAt: before?.occurredAt,
              beforeEntityId: before?.entityId,
              mode: input.linkedOnly ? "linked" : "participants",
            });
      const items = await page(input.limit, position.value);
      const last = items.at(-1);
      const next = last && {
        occurredAt: new Date(last.occurredAt).toISOString(),
        entityId: last.entityId,
      };
      const more = items.length === input.limit && next && (await page(1, next)).length > 0;
      return { items, nextCursor: position.next(more ? next : null) };
    },
    getInteraction: (entityId: string) => interactions.workspaceRecord(entityId),
    createInteraction: ({ records }: McpInput<"create_interactions">) =>
      runRecordBatch(
        records,
        async ({ sourceMessageId, ...input }) => {
          if (sourceMessageId)
            return {
              // Asking to record this message is the owner's approval of the summary's audience.
              record: await interactions.publishInteraction({
                ...input,
                messageId: sourceMessageId,
                consentToContactAudience: true,
              }),
            };
          return {
            record: await interactions.createInteraction({
              ...input,
              occurredAt: new Date(input.occurredAt),
              endedAt: input.endedAt == null ? input.endedAt : new Date(input.endedAt),
            }),
          };
        },
        (detail) => detail.record.entityId,
      ),
    updateInteraction: ({ updates }: McpInput<"update_interactions">) =>
      runRecordBatch(
        updates,
        async ({ recordId, changes }) => ({
          record: await interactions.updateInteraction(recordId, changes),
        }),
        (detail) => detail.record.entityId,
      ),
    async requireContact(entityId: string) {
      await contacts.getContact(entityId);
    },
    async requireInteraction(entityId: string) {
      await interactions.get(entityId);
    },
  };
}
