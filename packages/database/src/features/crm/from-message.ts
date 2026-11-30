import {
  crmFromMessage,
  type CrmFromMessageInput,
  type CrmFromMessageResult,
} from "@substrate/contracts/crm/from-message";

import { requireAppEnabled } from "../../core/apps/access";
import { parseInput } from "../../core/contacts/inputs";
import { commit } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { companiesRepository } from "../contacts/companies";
import { contactApplicationRepository } from "../contacts/repository";
import { messageEntityReferences } from "../context/schema";
import { recordSource } from "../context/source";
import { requireMessage } from "../messaging/access";
import { referenceChangeHints } from "../realtime/routing";
import { crmRepository } from "./repository";

export async function createCrmFromMessageInContext(
  context: RepositoryContext,
  identity: SessionIdentity,
  input: CrmFromMessageInput,
): Promise<CrmFromMessageResult> {
  const value = parseInput(crmFromMessage, input);
  if (
    value.organizationId !== context.scope.organizationId ||
    identity.organizationId !== context.scope.organizationId
  )
    throw new AccessDeniedError();
  return context.transaction(async (ctx) => {
    // Companies and contacts are core; only deals need the CRM app.
    if (value.kind === "deal") await requireAppEnabled(ctx, "crm");
    const resolved = await workspaceContext(ctx.db, identity);
    if (resolved.context.scope.actorEntityId !== ctx.scope.actorEntityId)
      throw new AccessDeniedError();

    const { conversation, message } = await requireMessage(ctx.db, identity, value.messageId);
    if (message.deletedAt || conversation.organizationId !== ctx.scope.organizationId)
      throw new AccessDeniedError();
    if (conversation.subjectEntityId) await ctx.requireAccess(conversation.subjectEntityId, "view");

    const { organizationId, actorEntityId } = ctx.scope;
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
      else entityId = (await crm.createDeal(value.fields)).entityId;
      const record = { entityId, entityType: value.kind, accessEntityId: entityId };
      const source = { conversationId: conversation.id, messageId: value.messageId };
      await recordSource(ctx, source, record, { conversation, message });
      if (value.associate) {
        await ctx.db.insert(messageEntityReferences).values({
          organizationId,
          ...source,
          entityId,
          entityType: value.kind,
          purpose: "association",
          createdByActorEntityId: actorEntityId,
        });
        await recordActivity(
          ctx,
          { entityId, action: "discussion_linked", message: source },
          record,
        );
      }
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
