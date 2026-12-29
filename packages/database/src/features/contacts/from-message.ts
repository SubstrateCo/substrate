import {
  contactFromMessage,
  type ContactFromMessage,
  type ContactFromMessageInput,
  type ContactFromMessageResult,
} from "@substrate/contracts/contacts/from-message";
import { companyFields } from "@substrate/contracts/contacts/input";

import { commit } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { parseInput } from "../../core/validation";
import { AccessDeniedError } from "../../errors";
import { recordAssociation, recordSource } from "../context/source";
import { requireMessage } from "../messaging/access";
import { referenceChangeHints } from "../realtime/routing";
import { companiesRepository } from "./companies";
import { contactApplicationRepository } from "./repository";

export async function createContactFromMessageInContext(
  context: RepositoryContext,
  identity: SessionIdentity,
  input: ContactFromMessageInput,
): Promise<ContactFromMessageResult> {
  return createFromMessage(context, identity, parseInput(contactFromMessage, input));
}

export async function createFromMessage(
  context: RepositoryContext,
  identity: SessionIdentity,
  value: ContactFromMessage,
): Promise<ContactFromMessageResult> {
  if (
    value.organizationId !== context.scope.organizationId ||
    identity.organizationId !== context.scope.organizationId
  )
    throw new AccessDeniedError();
  return context.transaction(async (ctx) => {
    const resolved = await workspaceContext(ctx.db, identity);
    if (resolved.context.scope.actorEntityId !== ctx.scope.actorEntityId)
      throw new AccessDeniedError();

    const { conversation, message } = await requireMessage(ctx.db, identity, value.messageId);
    if (message.deletedAt || conversation.organizationId !== ctx.scope.organizationId)
      throw new AccessDeniedError();
    if (conversation.subjectEntityId) await ctx.requireAccess(conversation.subjectEntityId, "view");

    const { organizationId } = ctx.scope;
    const fingerprint = requestFingerprint({
      messageId: value.messageId,
      kind: value.kind,
      fields: value.kind === "company" ? companyFields.parse(value.fields) : value.fields,
      consentToRecordAudience: value.consentToRecordAudience,
      associate: value.associate,
    });
    const previous = await previousRequest(
      ctx,
      "contact_from_message",
      value.requestId,
      fingerprint,
    );
    const contacts = contactApplicationRepository(ctx);
    const companies = companiesRepository(ctx);
    let entityId: string;
    if (previous) {
      if (value.kind === "company") await companies.getCompany(previous);
      else await contacts.getContact(previous);
      entityId = previous;
    } else {
      if (value.kind === "company")
        entityId = (await companies.createCompany(value.fields)).entityId;
      else entityId = (await contacts.createContact(value.fields)).entityId;
      const record = { entityId, entityType: value.kind, accessEntityId: entityId };
      const source = { conversationId: conversation.id, messageId: value.messageId };
      await recordSource(ctx, source, record, { conversation, message });
      if (value.associate) await recordAssociation(ctx, source, record);
      await recordRequest(ctx, "contact_from_message", value.requestId, entityId);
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

export function createContactFromMessage(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  input: ContactFromMessageInput,
) {
  return commit(db, async (tx) => {
    const { context } = await workspaceContext(tx, identity);
    return createContactFromMessageInContext(context, identity, input);
  });
}
