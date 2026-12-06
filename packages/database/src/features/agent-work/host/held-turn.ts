import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { homedAgentIds } from "../device/device";
import { agentSessions } from "../queue/sessions.schema";
import { agentTurns } from "../turns/turns.schema";
import { and, eq, inArray, type SQL } from "drizzle-orm";

export type TurnRow = typeof agentTurns.$inferSelect;
export const liveStatuses = [...liveTurnStatuses];

/** Turns that match `conditions` and belong to the caller's agents homed on the calling device. */
export function homedTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  ...conditions: SQL[]
) {
  return and(
    ...conditions,
    eq(agentTurns.organizationId, identity.organizationId),
    eq(agentTurns.ownerUserId, identity.userId),
    inArray(agentTurns.userAgentId, homedAgentIds(db, identity, identity.deviceId)),
  );
}

export async function requireDeviceTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
) {
  const [turn] = await db
    .select()
    .from(agentTurns)
    .where(homedTurn(db, identity, eq(agentTurns.id, turnId)));
  if (!turn) throw new AccessDeniedError();
  return turn;
}

export function holds(turn: TurnRow, deviceId: string, attempt: number) {
  return (
    liveStatuses.includes(turn.status) &&
    turn.leaseDeviceId === deviceId &&
    turn.attempt === attempt
  );
}

/** `requireHeldTurn` for several turns in one read, with the error of the first that fails. */
export async function requireHeldTurns(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turns: { turnId: string; attempt: number }[],
) {
  if (!turns.length) return [];
  const rows = await db
    .select()
    .from(agentTurns)
    .where(
      homedTurn(
        db,
        identity,
        inArray(
          agentTurns.id,
          turns.map((turn) => turn.turnId),
        ),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return turns.map(({ turnId, attempt }) => {
    const turn = byId.get(turnId);
    if (!turn) throw new AccessDeniedError();
    if (!holds(turn, identity.deviceId, attempt))
      throw new ConflictError("This device no longer runs this turn.");
    return turn;
  });
}

/** `requireHeldTurn` with the turn's session, in one read. */
export async function requireHeldTurnWithSession(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  attempt: number,
) {
  const [row] = await db
    .select({ turn: agentTurns, session: agentSessions })
    .from(agentTurns)
    .leftJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .where(homedTurn(db, identity, eq(agentTurns.id, turnId)));
  if (!row) throw new AccessDeniedError();
  if (!holds(row.turn, identity.deviceId, attempt))
    throw new ConflictError("This device no longer runs this turn.");
  return row;
}

export async function requireHeldTurn(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  turnId: string,
  attempt: number,
) {
  const turn = await requireDeviceTurn(db, identity, turnId);
  if (!holds(turn, identity.deviceId, attempt))
    throw new ConflictError("This device no longer runs this turn.");
  return turn;
}
