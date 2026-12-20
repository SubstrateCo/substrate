import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import {
  crmFromMessage,
  type CrmFromMessageInput,
  type CrmFromMessageResult,
} from "@substrate/contracts/crm/from-message";
import type { VariantWrite } from "@substrate/contracts/objects/variants";

import { requireAppEnabled } from "../../core/apps/access";
import { parseInput } from "../../core/contacts/inputs";
import { commit } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError, ValidationError } from "../../errors";
import { companiesRepository } from "../contacts/companies";
import { contactApplicationRepository } from "../contacts/repository";
import { recordAssociation, recordSource } from "../context/source";
import { requireMessage } from "../messaging/access";
import { referenceChangeHints } from "../realtime/routing";
import { crmRepository } from "./repository";

export async function createCrmFromMessageInContext(
  context: RepositoryContext,
  identity: SessionIdentity,
  input: CrmFromMessageInput,
  options: { variant?: VariantWrite; variantExtensions?: ScalarExtensionWrite } = {},
): Promise<CrmFromMessageResult> {
  const value = parseInput(crmFromMessage, input);
  if (value.kind !== "deal" && (options.variant || options.variantExtensions))
    throw new ValidationError("Variant writes require a deal.");
  if (
    value.organizationId !== context.scope.organizationId ||
    identity.organizationId !== context.scope.organizationId
  )
    throw new AccessDeniedError();
  return context.transaction(async (ctx) => {
    if (value.kind === "deal") await requireAppEnabled(ctx, "crm");
    const resolved = await workspaceContext(ctx.db, identity);
    if (resolved.context.scope.actorEntityId !== ctx.scope.actorEntityId)
      throw new AccessDeniedError();

    const { conversation, message } = await requireMessage(ctx.db, identity, value.messageId);
    if (message.deletedAt || conversation.organizationId !== ctx.scope.organizationId)
      throw new AccessDeniedError();
    if (conversation.subjectEntityId) await ctx.requireAccess(conversation.subjectEntityId, "view");

    const { organizationId } = ctx.scope;
    const fields =
      value.kind === "deal"
        ? { ...value.fields, contactEntityIds: [...value.fields.contactEntityIds].sort() }
        : value.fields;
    const fingerprint = requestFingerprint({
      messageId: value.messageId,
      kind: value.kind,
      fields,
      consentToRecordAudience: value.consentToRecordAudience,
      associate: value.associate,
      ...(options.variant !== undefined && { variant: options.variant }),
      ...(options.variantExtensions !== undefined && {
        variantExtensions: options.variantExtensions,
      }),
    });
    const previous = await previousRequest(ctx, "crm_from_message", value.requestId, fingerprint);
    const crm = crmRepository(ctx);
    const contacts = contactApplicationRepository(ctx);
    const companies = companiesRepository(ctx);
    let entityId: string;
    if (previous) {
      if (value.kind === "company") await companies.getCompany(previous);
      else if (value.kind === "contact") await contacts.getContact(previous);
      else await crm.getDeal(previous);
      entityId = previous;
    } else {
      if (value.kind === "company")
        entityId = (await companies.createCompany(value.fields)).entityId;
      else if (value.kind === "contact")
        entityId = (await contacts.createContact(value.fields)).entityId;
      else entityId = (await crm.createDeal({ ...value.fields, ...options })).entityId;
      const record = { entityId, entityType: value.kind, accessEntityId: entityId };
      const source = { conversationId: conversation.id, messageId: value.messageId };
      await recordSource(ctx, source, record, { conversation, message });
      if (value.associate) await recordAssociation(ctx, source, record);
      await recordRequest(ctx, "crm_from_message", value.requestId, entityId);
    }
    if (previous)
      for (const hint of referenceChangeHints(
        organizationId,
        [{ entityId, entityType: value.kind, accessEntityId: entityId }],
        { id: value.messageId, conversationId: conversation.id },
      ))
        ctx.effects.hint(hint);
    return { entityId, entityType: value.kind };
  });
}

export function createCrmFromMessage(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  input: CrmFromMessageInput,
) {
  return commit(db, async (tx) => {
    const { context } = await workspaceContext(tx, identity);
    return createCrmFromMessageInContext(context, identity, input);
  });
}
