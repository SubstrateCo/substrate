import type { DatabaseExecutor } from "../../core/executor";
import { meetingRings } from "./rings/rings.schema";
import {
  meetingCalls,
  meetingConnections,
  meetingDemands,
  meetingEndpoints,
  meetingTracks,
} from "./schema";
import { sql } from "drizzle-orm";

/**
 * Deletes the media state of calls that ended before `endedBefore` and have no relay credential or
 * media session left to release. The call row stays: its timeline message reads only the call.
 * One statement deletes children before parents, so the foreign keys hold. Returns the calls.
 */
export async function deleteEndedCallState(db: DatabaseExecutor, endedBefore: Date, limit: number) {
  const [row] = await db.execute<{ calls: number }>(sql`
    WITH calls AS (
      SELECT DISTINCT ${meetingCalls.id} AS id FROM ${meetingEndpoints}
      JOIN ${meetingCalls} ON ${meetingCalls.id} = ${meetingEndpoints.callId}
      WHERE ${meetingCalls.endedAt} < ${endedBefore.toISOString()}::timestamptz
        AND NOT EXISTS (SELECT 1 FROM ${meetingEndpoints} pending
          WHERE pending.call_id = ${meetingCalls.id} AND pending.turn_username IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM ${meetingConnections}
          JOIN ${meetingEndpoints} owner ON owner.id = ${meetingConnections.endpointId}
          WHERE owner.call_id = ${meetingCalls.id} AND ${meetingConnections.providerSessionId} IS NOT NULL)
      LIMIT ${limit}
    ),
    ended AS (
      SELECT organization_id, id FROM ${meetingEndpoints} WHERE call_id IN (SELECT id FROM calls)
    ),
    tracks AS (
      DELETE FROM ${meetingTracks} WHERE (organization_id, endpoint_id) IN (SELECT * FROM ended)
    ),
    demands AS (
      DELETE FROM ${meetingDemands}
      WHERE (organization_id, receiver_endpoint_id) IN (SELECT * FROM ended)
        OR (organization_id, source_endpoint_id) IN (SELECT * FROM ended)
    ),
    rings AS (DELETE FROM ${meetingRings} WHERE call_id IN (SELECT id FROM calls)),
    connections AS (
      DELETE FROM ${meetingConnections} WHERE (organization_id, endpoint_id) IN (SELECT * FROM ended)
    ),
    endpoints AS (
      DELETE FROM ${meetingEndpoints} WHERE (organization_id, id) IN (SELECT * FROM ended)
    )
    SELECT count(*)::int AS calls FROM calls`);
  return row!.calls;
}
