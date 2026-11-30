import { contactDetailActions, mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import {
  contactFields,
  contactWrite,
  type ContactWrite,
} from "@substrate/contracts/contacts/input";
import type { JsonValue } from "@substrate/contracts/harness-runtime";

import { enabledApps } from "../../core/apps/access";
import { contactInteractionRepository } from "../../core/contacts/interactions/interactions.repository";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { ValidationError } from "../../errors";
import { contactApplicationRepository } from "../contacts/repository";
import { contextContactInteractionRepository } from "../context/interactions/contact-interactions";
import { presentInteractions } from "../crm/activity/actor-views";
import { createCrmFromMessageInContext } from "../crm/from-message";
import { crmRepository } from "../crm/repository";
import { linkSummary } from "./links";
import { z } from "zod";

export function requireDialable(value: string, countryCode: string | undefined) {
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
  mcpTools.create_contact.input.pick({
    email: true,
    phone: true,
    phoneCountryCode: true,
    accountEntityId: true,
    title: true,
  }).shape,
);

type DetailChange = Parameters<
  ReturnType<typeof contactApplicationRepository>["mutateContactDetail"]
>[0];

function isDetailChange(change: ContactWrite): change is ContactWrite & DetailChange {
  return contactDetailActions.some((action) => action === change.action);
}

const accountsNeedCrm =
  "Accounts need the CRM app, which is off in this workspace. Leave accountEntityId and title out.";

export function mcpContactTools(context: RepositoryContext, identity: SessionIdentity) {
  const contacts = contactApplicationRepository(context);
  const interactions = contextContactInteractionRepository(context);
  const crmEnabled = async () => (await enabledApps(context)).includes("crm");
  const addContactDetails = async (
    contactEntityId: string,
    { email, phone, phoneCountryCode, accountEntityId, title }: z.output<typeof contactExtras>,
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
    if (accountEntityId)
      await crmRepository(context).setAffiliation({
        contactEntityId,
        accountEntityId,
        title: title ?? "",
        isPrimary: true,
      });
  };
  return {
    addContactDetails,
    async list(input: McpInput<"list_contacts">) {
      const limit = input.limit ?? 25;
      const rows = await contacts.listContacts({ ...input, limit });
      const last = rows.at(-1)?.contact.entityId;
      const more =
        rows.length === limit &&
        last !== undefined &&
        (await contacts.listContacts({ ...input, afterEntityId: last, limit: 1 })).length > 0;
      return { items: rows, nextAfterEntityId: more ? last : null };
    },
    async get(input: McpInput<"get_contact">) {
      const record = await contacts.getContact(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    async find(input: McpInput<"find_contacts">) {
      const rows = await contacts.findByIdentifier(input);
      return { items: rows.map(({ entityId, displayName }) => ({ entityId, displayName })) };
    },
    async create(input: McpInput<"create_contact">) {
      const { email, phone, phoneCountryCode, accountEntityId, title, ...fields } = input;
      if (phone) requireDialable(phone, phoneCountryCode);
      if (accountEntityId && !(await crmEnabled())) throw new ValidationError(accountsNeedCrm);
      const created = await contacts.createContact(fields);
      const contactEntityId = created.entityId;
      await addContactDetails(contactEntityId, {
        email,
        phone,
        phoneCountryCode,
        accountEntityId,
        title,
      });
      if (!email && !phone && !accountEntityId) return { record: created };
      const { identifiers, affiliations } = await contacts.getContact(contactEntityId);
      return { record: { ...created, identifiers, affiliations } };
    },
    async createFromMessage(input: McpInput<"create_contact_from_message">) {
      const { email, phone, phoneCountryCode, accountEntityId, title } = input;
      const { messageId, requestId, associate, consentToContactAudience: _consent } = input;
      if (phone) requireDialable(phone, phoneCountryCode);
      if (accountEntityId && !(await crmEnabled())) throw new ValidationError(accountsNeedCrm);
      const { entityId } = await createCrmFromMessageInContext(context, identity, {
        organizationId: context.scope.organizationId,
        kind: "contact",
        messageId,
        requestId,
        associate,
        consentToRecordAudience: true,
        fields: form(contactFields.strict(), {
          displayName: input.displayName,
          givenName: input.givenName,
          familyName: input.familyName,
          notes: input.notes,
        }),
      });
      await addContactDetails(entityId, { email, phone, phoneCountryCode, accountEntityId, title });
      return { entityId, record: await contacts.getContact(entityId) };
    },
    async update(input: McpInput<"update_contact">) {
      return { record: await contacts.updateContact(input.entityId, input) };
    },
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
    async archive(input: McpInput<"archive_contact">) {
      await contacts.archive(input.entityId, input.archived);
      return { record: await contacts.getContact(input.entityId) };
    },
    async listInteractions(input: McpInput<"list_interactions">) {
      // An account or deal needs the CRM app; the access check refuses it with APP_DISABLED.
      const access = await context.requireAccess(input.entityId, "view");
      const { entity } = access;
      const page = async (limit: number, before?: { occurredAt: string; entityId: string }) =>
        entity.entityType === "contact"
          ? presentInteractions(
              context,
              await contactInteractionRepository(context).listForContact(
                input.entityId,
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
          : crmRepository(context).timeline(input.entityId, {
              limit,
              beforeOccurredAt: before?.occurredAt,
              beforeEntityId: before?.entityId,
              mode: input.linkedOnly ? "linked" : "participants",
            });
      const items = await page(input.limit, input.before);
      const last = items.at(-1);
      const cursor = last && {
        occurredAt: new Date(last.occurredAt).toISOString(),
        entityId: last.entityId,
      };
      const more = items.length === input.limit && cursor && (await page(1, cursor)).length > 0;
      return { items, nextBefore: more ? cursor : null };
    },
    async searchInteractions(input: McpInput<"search_interactions">) {
      const until = input.until ?? new Date().toISOString();
      const from = input.from ?? new Date(Date.parse(until) - 86_400_000).toISOString();
      const page = await interactions.workspaceTimeline({
        organizationId: context.scope.organizationId,
        from,
        until,
        timeZone: "UTC",
        allTime: input.from ? undefined : "true",
        contactEntityId: input.contactEntityId,
        accountEntityId: input.accountEntityId,
        kind: input.kind,
        origin: input.origin,
        search: input.search,
        beforeOccurredAt: input.before?.occurredAt,
        beforeEntityId: input.before?.entityId,
      });
      return {
        items: page.items,
        nextBefore: page.nextCursor && {
          occurredAt: page.nextCursor.beforeOccurredAt,
          entityId: page.nextCursor.beforeEntityId,
        },
      };
    },
    getInteraction: (entityId: string) => interactions.workspaceRecord(entityId),
    async createInteraction(input: McpInput<"create_interaction">) {
      return {
        record: await interactions.createInteraction({
          ...input,
          occurredAt: new Date(input.occurredAt),
          endedAt: input.endedAt == null ? input.endedAt : new Date(input.endedAt),
        }),
      };
    },
    async updateInteraction(input: McpInput<"update_interaction">) {
      const { entityId, requestId: _request, ...changes } = input;
      return { record: await interactions.updateInteraction(entityId, changes) };
    },
    async publishInteraction(input: McpInput<"publish_interaction">) {
      return { record: await interactions.publishInteraction(input) };
    },
    async deleteInteraction(input: McpInput<"delete_interaction">) {
      await interactions.deleteInteraction(input.entityId);
      return { deleted: true as const, entityId: input.entityId };
    },
    async requireContact(entityId: string) {
      await contacts.getContact(entityId);
    },
    async requireInteraction(entityId: string) {
      await interactions.get(entityId);
    },
  };
}
