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
import { step, failWork } from "../../agent-work/workflow";
import { loadConversation, requireMessage } from "../../messaging/access";
import { requireChannelRename } from "../../messaging/conversations/channel-names";
import { Effect } from "effect";

const requireRecords = Effect.fn("requireRecords")(function* (
  ctx: RepositoryContext,
  ids: string[],
  level: PermissionLevel,
  type?: EntityType | readonly EntityType[],
) {
  if (ids.length) yield* step(() => ctx.requireAccessAll(ids, level, { type }));
});

/** A message the call names must be readable, not deleted, and in the caller's organization. */
const requireMessages = Effect.fn("requireMessages")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  ids: string[],
) {
  for (const id of ids) {
    const { conversation, message } = yield* step(() => requireMessage(ctx.db, identity, id));
    if (message.deletedAt || conversation.organizationId !== identity.organizationId)
      return yield* failWork(new AccessDeniedError());
  }
});

const requireTarget = Effect.fn("requireTarget")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  target: ToolTarget,
  input: JsonValue,
  level?: "view",
) {
  const ids = fieldValues(input, target.field);
  if (target.access === "message") yield* requireMessages(ctx, identity, ids);
  else if (target.access === "channel_owner")
    for (const id of ids) yield* step(() => requireChannelRename(ctx, identity, id));
  else if (target.access === "conversation")
    for (const id of ids) yield* step(() => loadConversation(ctx.db, identity, id));
  else yield* requireRecords(ctx, ids, level ?? target.access, target.type);
});

/**
 * Checks the access that a tool's declared targets need before its call waits for the owner.
 * Rules that the metadata cannot state stay with the proposal.
 */
export const requireProposalTargets = Effect.fn("requireProposalTargets")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  for (const target of definition.targets ?? []) yield* requireTarget(ctx, identity, target, input);
});

/**
 * Checks that the agent can still read what a stored call named before the call returns its
 * stored output again: the input's targets, the record the call created, and the records the
 * output shows. Channel rename targets also require current ownership.
 */
export const requireReplayTargets = Effect.fn("requireReplayTargets")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: JsonValue,
  output: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  for (const target of definition.targets ?? [])
    if (target.replay !== false) yield* requireTarget(ctx, identity, target, input, "view");
  const { creates } = definition;
  if (creates) yield* requireRecords(ctx, fieldValues(output, creates.field), "view", creates.type);
  for (const shown of definition.shows ?? [])
    yield* requireRecords(ctx, fieldValues(output, shown.field), "view", shown.type);
});
