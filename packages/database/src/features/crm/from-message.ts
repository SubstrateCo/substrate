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
import { recordActivity } from "../activity/record-activity";
import { contactApplicationRepository } from "../contacts/repository";
import { messageEntityReferences } from "../context/schema";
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
    if (value.kind !== "contact") await requireAppEnabled(ctx, "crm");
    const resolved = await workspaceContext(ctx.db, identity);
    if (resolved.context.scope.actorEntityId !== ctx.scope.actorEntityId)
      throw new AccessDeniedError();

    const { conversation, message } = await requireMessage(ctx.db, identity, value.messageId);
    if (message.deletedAt || conversation.organizationId !== ctx.scope.organizationId)
      throw new AccessDeniedError();
    if (conversation.taskEntityId) await ctx.requireAccess(conversation.taskEntityId, "view");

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
    let entityId: string;
    if (previous) {
      if (value.kind === "account") await crm.getAccount(previous);
      else if (value.kind === "contact") await contacts.getContact(previous);
      else await crm.getDeal(previous);
      entityId = previous;
    } else {
      if (value.kind === "account") entityId = (await crm.createAccount(value.fields)).entityId;
      else if (value.kind === "contact")
        entityId = (await contacts.createContact(value.fields)).entityId;
      else entityId = (await crm.createDeal(value.fields)).entityId;
      await ctx.db.insert(messageEntityReferences).values(
        (value.associate ? (["source", "association"] as const) : (["source"] as const)).map(
          (purpose) => ({
            organizationId,
            conversationId: conversation.id,
            messageId: value.messageId,
            entityId,
            entityType: value.kind,
            purpose,
            createdByActorEntityId: actorEntityId,
          }),
        ),
      );
      if (value.associate) await recordActivity(ctx, { entityId, action: "discussion_linked" });
      await recordRequest(ctx, "crm_from_message", value.requestId, entityId);
    }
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
