import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { ensureUserAgentActor } from "../../core/actors/provisioning";
import { commit } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { ValidationError } from "../../errors";
import { subscriptionTurnLevel } from "../agent-work/subscriptions/level";
import type { FileContentReader } from "./files";
import { executeAgentToolInTransaction, parseAgentToolInput } from "./tool-execution";
import { requireLiveTurn, requireTurnPlaces } from "./turn";
import { levelGate, writeGate } from "./write-gate";

/** Authorize before object storage I/O. Execution rechecks the lease before publishing metadata. */
export async function authorizeAgentFileUpload(
  db: DatabaseExecutor,
  owner: SessionIdentity & { userAgentId: string; installationId?: string },
  turn: TurnContext,
) {
  const actor = await ensureUserAgentActor(db, owner);
  const identity = { ...owner, actorEntityId: actor.entityId };
  await db.transaction(async (tx) => {
    await workspaceContext(tx, identity);
    const live = await requireLiveTurn(tx, identity, turn, owner.installationId);
    const blocked = writeGate(live, "upload_file");
    if (blocked) throw new ValidationError(blocked);
    const level = await subscriptionTurnLevel(tx, live);
    const rule = level ? levelGate(level, "upload_file") : null;
    if (rule?.type === "refuse") throw new ValidationError(rule.message);
    await requireTurnPlaces(tx, identity, live);
  });
}

type CallerIdentity = SessionIdentity & { actorEntityId: string; installationId?: string };

export async function executeAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  identity: CallerIdentity,
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader?: FileContentReader,
) {
  const input = parseAgentToolInput(tool, raw);
  return commit(db, (tx) => executeAgentToolInTransaction(tx, identity, tool, input, turn, reader));
}

/** Runs a call for the owner's agent, provisioning the agent's actor in this organization. */
export async function executeUserAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  owner: SessionIdentity & { userAgentId: string; installationId?: string },
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader?: FileContentReader,
) {
  const { organizationId, userId, installationId } = owner;
  const actor = await ensureUserAgentActor(db, owner);
  return executeAgentTool(
    db,
    { organizationId, userId, actorEntityId: actor.entityId, installationId },
    tool,
    raw,
    turn,
    reader,
  );
}
