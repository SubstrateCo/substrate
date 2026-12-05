import {
  fieldValues,
  mcpTools,
  type ServerToolName,
  type ToolDefinition,
  type ToolTarget,
} from "@substrate/contracts/agent-tools/tools";
import type { JsonValue } from "@substrate/contracts/json";
import type { EntityType } from "@substrate/contracts/records";

import type { PermissionLevel, RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";
import { loadConversation, requireMessage } from "../../messaging/access";
import { requireChannelRename } from "../../messaging/conversations/channel-names";

async function requireRecords(
  ctx: RepositoryContext,
  ids: string[],
  level: PermissionLevel,
  type?: EntityType | readonly EntityType[],
) {
  if (ids.length) await ctx.requireAccessAll(ids, level, { type });
}

/** A message the call names must be readable, not deleted, and in the caller's organization. */
async function requireMessages(ctx: RepositoryContext, identity: SessionIdentity, ids: string[]) {
  for (const id of ids) {
    const { conversation, message } = await requireMessage(ctx.db, identity, id);
    if (message.deletedAt || conversation.organizationId !== identity.organizationId)
      throw new AccessDeniedError();
  }
}

async function requireTarget(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  target: ToolTarget,
  input: JsonValue,
  level?: "view",
) {
  const ids = fieldValues(input, target.field);
  if (target.access === "message") await requireMessages(ctx, identity, ids);
  else if (target.access === "channel_owner")
    for (const id of ids) await requireChannelRename(ctx, identity, id);
  else if (target.access === "conversation")
    for (const id of ids) await loadConversation(ctx.db, identity, id);
  else await requireRecords(ctx, ids, level ?? target.access, target.type);
}

/**
 * Checks the access that a tool's declared targets need before its call waits for the owner.
 * Rules that the metadata cannot state stay with the proposal.
 */
export async function requireProposalTargets(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  for (const target of definition.targets ?? []) await requireTarget(ctx, identity, target, input);
}

/**
 * Checks that the agent can still read what a stored call named before the call returns its
 * stored output again: the input's targets, the record the call created, and the records the
 * output shows. Channel rename targets also require current ownership.
 */
export async function requireReplayTargets(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: JsonValue,
  output: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  for (const target of definition.targets ?? [])
    if (target.replay !== false) await requireTarget(ctx, identity, target, input, "view");
  const { creates } = definition;
  if (creates) await requireRecords(ctx, fieldValues(output, creates.field), "view", creates.type);
  for (const shown of definition.shows ?? [])
    await requireRecords(ctx, fieldValues(output, shown.field), "view", shown.type);
}
