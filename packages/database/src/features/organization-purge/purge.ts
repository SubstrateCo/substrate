import type {
  FinalObjectKey,
  StorageObjectKey,
  TemporaryObjectKey,
} from "@substrate/contracts/files/object-keys";
import { pictureObjectKey } from "@substrate/contracts/files/pictures";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../core/actors/external-assistants.schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { consumePurgeLease, PurgeStopped, type ScheduledPurge } from "../../core/billing/deletion";
import { commit, effectsFor, type Committed } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { storageCandidates } from "../../core/storage/schema";
import { endExternalConnection } from "../external-assistants/identity/repository";
import { claimCall, reconcileCall, revokeMeetingParticipation } from "../meetings/repository";
import { meetingCalls, meetingEndpoints } from "../meetings/schema";
import { verifyWorkspaceRuntime } from "../workspace-schema/runtime-readiness";
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";

/** Relay credentials and media sessions the provider still holds for the purged calls. */
export interface MeetingRelease {
  providerSessionIds: string[];
  turnUsernames: string[];
}

export interface OrganizationPurge {
  /** Changes other organizations see: ended calls and partner conversations. Publish them. */
  committed: Committed<unknown>[];
  /** Media named by the deleted rows. Release it if no releaseMedia callback was supplied. */
  media: MeetingRelease;
  /**
   * Delete these objects and everything under these prefixes. `keys` are also recorded as
   * storage candidates, so the storage cleanup deletes them if the caller fails to.
   */
  objects: { keys: StorageObjectKey[]; prefixes: string[] };
}

/** The organization's own object prefixes; user-owned objects live under `users/`. */
function organizationObjectPrefixes(organizationId: string) {
  const owner = `organizations/${encodeURIComponent(organizationId)}/`;
  return [`objects/${owner}`, `temporary/${owner}`, `previews/objects/${owner}`];
}

/** Calls that are the organization's: in its conversations, or hosted by one of its actors. */
const purgedCalls = (organizationId: string) =>
  sql`SELECT id FROM meeting_calls
    WHERE organization_id = ${organizationId} OR host_organization_id = ${organizationId}`;
/** Actors of the organization. Entity ids are unique across organizations. */
const purgedActors = (organizationId: string) =>
  sql`SELECT entity_id FROM actors WHERE organization_id = ${organizationId}`;

async function count(db: DatabaseExecutor, statement: SQL) {
  const [row] = await db.execute<{ n: number }>(
    sql`WITH changed AS (${statement} RETURNING 1) SELECT count(*)::int AS n FROM changed`,
  );
  return row!.n;
}

/**
 * Runs a bounded delete until a batch comes back short of `limit`: each batch is its own
 * statement. Without a limit it runs until a batch deletes nothing, for deletes whose next batch
 * depends on the last one.
 */
async function drain(run: () => Promise<number>, limit = 1) {
  while ((await run()) >= limit);
}

/** Deletes up to `limit` rows of `table` that match `where`, by row address. */
function deleteBatch(table: string, where: SQL, limit: number) {
  return sql`DELETE FROM ${sql.identifier(table)} WHERE ctid = ANY(ARRAY(
    SELECT ctid FROM ${sql.identifier(table)} WHERE ${where} LIMIT ${limit}))`;
}

async function meetingRelease(db: DatabaseExecutor, organizationId: string) {
  const [row] = await db.execute<{ sessions: string[]; usernames: string[] }>(sql`
    WITH endpoint AS (
      SELECT organization_id, id, turn_username FROM meeting_endpoints
      WHERE call_id IN (${purgedCalls(organizationId)})
        OR actor_organization_id = ${organizationId}
    )
    SELECT
      ARRAY(SELECT turn_username FROM endpoint WHERE turn_username IS NOT NULL) AS usernames,
      ARRAY(SELECT provider_session_id FROM meeting_connections
        WHERE provider_session_id IS NOT NULL
          AND (organization_id, endpoint_id) IN (SELECT organization_id, id FROM endpoint)
      ) AS sessions`);
  return { providerSessionIds: row!.sessions, turnUsernames: row!.usernames };
}

/**
 * Ends the organization's live calls and its people's participation in other calls, and returns
 * what the provider still holds for every call row the purge deletes. Release it before the purge
 * deletes the rows; the purge ends calls again to catch what started meanwhile.
 */
export async function endOrganizationMeetings(
  db: DatabaseExecutor,
  organizationId: string,
  analyticsRole?: string | null,
): Promise<Committed<MeetingRelease> | null> {
  // Both external release and the database batches start here. A deleted organization
  // needs only storage cleanup; a live one with a missing binding must fail.
  const { status } = await verifyWorkspaceRuntime(db, organizationId, analyticsRole);
  if (status === "absent") return null;
  if (status !== "safe") throw new Error(`Workspace is not ready for purge: ${status}.`);
  return commit(db, async (tx) => {
    const calls = await tx
      .select()
      .from(meetingCalls)
      .where(
        and(
          isNull(meetingCalls.endedAt),
          or(
            eq(meetingCalls.organizationId, organizationId),
            eq(meetingCalls.hostOrganizationId, organizationId),
          ),
        ),
      )
      .orderBy(asc(meetingCalls.id));
    for (const call of calls) {
      const current = await claimCall(tx, call);
      if (current.endedAt) continue;
      await tx
        .update(meetingCalls)
        .set({ endedAt: new Date() })
        .where(eq(meetingCalls.id, call.id));
      current.endedAt = new Date();
      await reconcileCall(tx, current);
    }
    const participants = await tx
      .selectDistinct({ actorId: meetingEndpoints.actorEntityId })
      .from(meetingEndpoints)
      .where(
        and(
          eq(meetingEndpoints.actorOrganizationId, organizationId),
          isNull(meetingEndpoints.endedAt),
        ),
      );
    for (const { actorId } of participants) await revokeMeetingParticipation(tx, actorId);
    return meetingRelease(tx, organizationId);
  });
}

/**
 * Records every object key the organization's rows name, before the rows go. The prefixes need no
 * rows: they are derived from the organization's id.
 */
async function recordObjects(db: DatabaseExecutor, organizationId: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.execute<{
      files: FinalObjectKey[];
      uploads: TemporaryObjectKey[];
      projects: string[];
    }>(sql`
      SELECT
        ARRAY(SELECT object_key FROM stored_files WHERE organization_id = ${organizationId}) AS files,
        ARRAY(SELECT temporary_key FROM file_uploads WHERE organization_id = ${organizationId})
          AS uploads,
        ARRAY(SELECT entity_id::text FROM entities
          WHERE organization_id = ${organizationId} AND entity_type = 'project')
          AS projects`);
    const keys = [
      ...row!.files,
      ...row!.uploads,
      pictureObjectKey("organization-logo", organizationId),
      // Icons are keyed by project, not by organization, and outlive an icon's removal.
      ...row!.projects.map((id) => pictureObjectKey("project-icon", id)),
    ];
    for (let start = 0; start < keys.length; start += 1_000)
      await tx
        .insert(storageCandidates)
        .values(keys.slice(start, start + 1_000).map((objectKey) => ({ objectKey })))
        .onConflictDoNothing();
    return keys;
  });
}

/**
 * Deletes what the organization wrote in conversations other organizations host: its messages
 * with their threads, its reactions, its participants, and sharing events that name it. A thread
 * goes with its root, so replies from other organizations under the organization's root go too.
 */
async function purgePartnerMessaging({ db, organizationId, batchSize: limit, result }: PurgeRun) {
  const authored = sql`
    SELECT m.conversation_id, m.id, m.thread_id FROM messaging_messages m
    JOIN messaging_conversations c ON c.id = m.conversation_id
    WHERE m.author_actor_entity_id IN (${purgedActors(organizationId)})
      AND c.organization_id <> ${organizationId}`;
  await drain(
    () =>
      count(
        db,
        sql`DELETE FROM messaging_reactions WHERE (message_id, actor_entity_id, emoji) IN (
        SELECT r.message_id, r.actor_entity_id, r.emoji FROM messaging_reactions r
        JOIN messaging_participants p
          ON p.conversation_id = r.conversation_id AND p.actor_entity_id = r.actor_entity_id
        JOIN messaging_conversations c ON c.id = p.conversation_id
        WHERE p.actor_entity_id IN (${purgedActors(organizationId)})
          AND c.organization_id <> ${organizationId}
        LIMIT ${limit})`,
      ),
    limit,
  );
  // A reply can outlive a foreign participant's post, or be deleted in a later batch.
  await drain(
    () =>
      count(
        db,
        sql`UPDATE messaging_messages SET reply_to_message_id = NULL
    WHERE id IN (SELECT reply.id FROM messaging_messages reply
      JOIN messaging_messages target ON target.id = reply.reply_to_message_id
      JOIN messaging_conversations c ON c.id = target.conversation_id
      LEFT JOIN messaging_messages root ON root.id = target.thread_id
      WHERE c.organization_id = ${organizationId} OR target.author_organization_id = ${organizationId}
        OR root.author_organization_id = ${organizationId}
      LIMIT ${limit})`,
      ),
    limit,
  );
  // Replies first: a root cannot go while a reply names it.
  await drain(
    () =>
      count(
        db,
        sql`DELETE FROM messaging_messages WHERE id IN (
        WITH authored AS (${authored})
        (SELECT id FROM authored WHERE thread_id IS NOT NULL
          UNION SELECT reply.id FROM authored root
          JOIN messaging_messages reply
            ON reply.conversation_id = root.conversation_id AND reply.thread_id = root.id
          WHERE root.thread_id IS NULL)
        LIMIT ${limit})`,
      ),
    limit,
  );
  await drain(
    () =>
      count(
        db,
        sql`DELETE FROM messaging_messages WHERE id IN (
        SELECT id FROM (${authored}) authored LIMIT ${limit})`,
      ),
    limit,
  );
  // A settled root names the participant who settled it; the participant goes next.
  await db.execute(sql`
    UPDATE messaging_messages m SET settled_at = NULL, settled_by_actor_entity_id = NULL
    FROM messaging_participants p
    JOIN messaging_conversations c ON c.id = p.conversation_id
    WHERE p.actor_entity_id IN (${purgedActors(organizationId)})
      AND c.organization_id <> ${organizationId}
      AND m.conversation_id = p.conversation_id
      AND m.settled_by_actor_entity_id = p.actor_entity_id`);
  // Each batch commits the outbox hints with the last evidence of participation.
  await drain(async () => {
    const batch = await commit(db, async (tx) => {
      const deleted = await tx.execute<{ id: string }>(sql`
        DELETE FROM messaging_participants WHERE (conversation_id, actor_entity_id) IN (
          SELECT p.conversation_id, p.actor_entity_id FROM messaging_participants p
          JOIN messaging_conversations c ON c.id = p.conversation_id
          WHERE p.actor_entity_id IN (${purgedActors(organizationId)})
            AND c.organization_id <> ${organizationId}
          LIMIT ${limit}) RETURNING conversation_id AS id`);
      for (const { id } of deleted)
        effectsFor(tx).hint({ audience: realtimeKeys.conversation(id), domain: "messaging" });
      return deleted.length;
    });
    if (batch.result) result.committed.push(batch);
    return batch.result;
  }, limit);
  await db.execute(sql`
    DELETE FROM messaging_sharing_events
    WHERE organization_id = ${organizationId} OR target_organization_id = ${organizationId}`);
}

/**
 * Deletes the purged calls and the organization's endpoints in other calls, children first, and
 * returns the provider media that the deleted rows named.
 */
async function purgeMeetings({ db, organizationId, batchSize: limit, confirmed }: PurgeRun) {
  const media: MeetingRelease = { providerSessionIds: [], turnUsernames: [] };
  /** Runs one batch; `deleted` is the statement's last step, which deletes the batch's parents. */
  const batch = async (statement: SQL) => {
    const query = sql`
      ${statement},
      released AS (
        DELETE FROM meeting_connections
        WHERE (organization_id, endpoint_id) IN (SELECT * FROM endpoint)
        RETURNING provider_session_id
      ),
      ended AS (
        DELETE FROM meeting_endpoints WHERE (organization_id, id) IN (SELECT * FROM endpoint)
        RETURNING turn_username
      )
      SELECT (SELECT count(*)::int FROM deleted) AS n,
        ARRAY(SELECT provider_session_id FROM released WHERE provider_session_id IS NOT NULL)
          AS sessions,
        ARRAY(SELECT turn_username FROM ended WHERE turn_username IS NOT NULL) AS usernames`;
    const remove = async (tx: DatabaseExecutor) => {
      const [row] = await tx.execute<{ n: number; sessions: string[]; usernames: string[] }>(query);
      // Roll back if media appeared after the provider release. Retry from its saved references.
      if (
        confirmed &&
        (row!.sessions.some((id) => !confirmed.sessions.has(id)) ||
          row!.usernames.some((name) => !confirmed.usernames.has(name)))
      )
        throw new Error("Meeting media changed during organization purge.");
      media.providerSessionIds.push(...row!.sessions);
      media.turnUsernames.push(...row!.usernames);
      return row!.n;
    };
    return confirmed ? db.transaction(remove) : remove(db);
  };
  await drain(
    () =>
      batch(
        sql`WITH call AS (${purgedCalls(organizationId)} LIMIT ${limit}),
      endpoint AS (
        SELECT organization_id, id FROM meeting_endpoints WHERE call_id IN (SELECT id FROM call)
      ),
      tracks AS (
        DELETE FROM meeting_tracks WHERE (organization_id, endpoint_id) IN (SELECT * FROM endpoint)
      ),
      demands AS (
        DELETE FROM meeting_demands
        WHERE (organization_id, receiver_endpoint_id) IN (SELECT * FROM endpoint)
          OR (organization_id, source_endpoint_id) IN (SELECT * FROM endpoint)
      ),
      rings AS (DELETE FROM meeting_rings WHERE call_id IN (SELECT id FROM call)),
      deleted AS (DELETE FROM meeting_calls WHERE id IN (SELECT id FROM call) RETURNING 1)`,
      ),
    limit,
  );
  await drain(
    () =>
      batch(
        sql`WITH endpoint AS (
        SELECT organization_id, id FROM meeting_endpoints
        WHERE actor_organization_id = ${organizationId} LIMIT ${limit}
      ),
      track AS (
        SELECT organization_id, id FROM meeting_tracks
        WHERE (organization_id, endpoint_id) IN (SELECT * FROM endpoint)
      ),
      tracks AS (
        DELETE FROM meeting_tracks
        WHERE (organization_id, endpoint_id) IN (SELECT * FROM endpoint)
          OR (organization_id, source_track_id) IN (SELECT * FROM track)
      ),
      demands AS (
        DELETE FROM meeting_demands
        WHERE (organization_id, receiver_endpoint_id) IN (SELECT * FROM endpoint)
          OR (organization_id, source_endpoint_id) IN (SELECT * FROM endpoint)
      ),
      rings AS (
        DELETE FROM meeting_rings
        WHERE (organization_id, caller_endpoint_id) IN (SELECT * FROM endpoint)
      ),
      deleted AS (SELECT 1 FROM endpoint)`,
      ),
    limit,
  );
  await db.execute(sql`
    DELETE FROM meeting_rings
    WHERE caller_organization_id = ${organizationId} OR target_organization_id = ${organizationId}`);
  return media;
}

/**
 * Large tables that no delete check reads, deleted before the rows they name. Each predicate
 * matches an index: work items are found by agent, the others by organization.
 */
const leafTables = (organizationId: string): [string, SQL][] => [
  ["access_requests", sql`organization_id = ${organizationId}`],
  ["notifications", sql`organization_id = ${organizationId}`],
  ["entity_activity", sql`organization_id = ${organizationId}`],
  [
    "agent_work_items",
    sql`user_agent_id IN (SELECT user_agent_id FROM actors
      WHERE organization_id = ${organizationId} AND user_agent_id IS NOT NULL)`,
  ],
  ["agent_turns", sql`organization_id = ${organizationId}`],
  ["idempotent_requests", sql`organization_id = ${organizationId}`],
  ["entity_links", sql`organization_id = ${organizationId}`],
  ["table_row_references", sql`organization_id = ${organizationId}`],
];

/**
 * Entities that no remaining entity of the organization depends on through a key that a delete
 * checks: a container and its contents, a parent task or folder and its children, a project and
 * its tasks, a calendar and its events, a table and its rows. Actors go last, with the organization.
 */
const leafEntities = (organizationId: string, limit: number, workspace: SQL) => sql`
  SELECT e.entity_id FROM entities e
  WHERE e.organization_id = ${organizationId} AND e.entity_type <> 'actor'
    AND NOT EXISTS (SELECT 1 FROM entities c
      WHERE c.organization_id = e.organization_id AND c.access_entity_id = e.entity_id
        AND c.entity_id <> e.entity_id)
    AND NOT EXISTS (SELECT 1 FROM tasks t
      WHERE t.organization_id = e.organization_id AND t.parent_task_entity_id = e.entity_id)
    AND NOT EXISTS (SELECT 1 FROM tasks t
      WHERE t.organization_id = e.organization_id AND t.project_entity_id = e.entity_id)
    ${workspace}
    AND NOT EXISTS (SELECT 1 FROM file_folders ff
      WHERE ff.organization_id = e.organization_id AND ff.parent_folder_entity_id = e.entity_id)
    AND NOT EXISTS (SELECT 1 FROM library_files lf
      WHERE lf.organization_id = e.organization_id AND lf.parent_folder_entity_id = e.entity_id)
    AND NOT EXISTS (SELECT 1 FROM calendar_events ev
      WHERE ev.organization_id = e.organization_id AND ev.calendar_entity_id = e.entity_id)
  LIMIT ${limit}`;

interface PurgeOptions {
  scheduled?: ScheduledPurge;
  batchSize?: number;
  analyticsRole?: string | null;
  /** Runs outside transactions before deletion. Reject if any media remains unconfirmed. */
  releaseMedia?: (media: MeetingRelease) => Promise<void>;
}

interface PurgeRun extends PurgeOptions {
  db: DatabaseExecutor;
  confirmed?: { sessions: Set<string>; usernames: Set<string> };
  organizationId: string;
  batchSize: number;
  result: OrganizationPurge;
}

/** The purge in order. Each step deletes by predicate, so any step may run again. */
export const purgeSteps: ((run: PurgeRun) => Promise<void | "absent">)[] = [
  async (run) => {
    const ended = await endOrganizationMeetings(run.db, run.organizationId, run.analyticsRole);
    if (!ended) return "absent";
    run.result.committed.push(ended);
    if (run.releaseMedia) {
      await run.releaseMedia(ended.result);
      run.confirmed = {
        sessions: new Set(ended.result.providerSessionIds),
        usernames: new Set(ended.result.turnUsernames),
      };
    }
  },
  async ({ db, organizationId, result }) => {
    result.objects.keys = await recordObjects(db, organizationId);
  },
  purgePartnerMessaging,
  async (run) => {
    run.result.media = await purgeMeetings(run);
  },
  async ({ db, organizationId, batchSize }) => {
    for (const [table, where] of leafTables(organizationId))
      await drain(() => count(db, deleteBatch(table, where, batchSize)), batchSize);
    // Break the table/primary-column cycle before deleting the table's entity.
    await db.execute(sql`UPDATE data_tables SET primary_column_id = NULL
      WHERE organization_id = ${organizationId} AND primary_column_id IS NOT NULL`);
  },
  // Credentials and OAuth grants have no organization key. End them while the agents still exist.
  async ({ db, organizationId, batchSize }) => {
    await drain(
      () =>
        db.transaction(async (tx) => {
          const agents = await tx
            .select({
              id: userAgents.id,
              userId: userAgents.userId,
              organizationId: userAgents.organizationId,
            })
            .from(userAgents)
            .innerJoin(externalAssistants, eq(externalAssistants.userAgentId, userAgents.id))
            .where(eq(userAgents.organizationId, organizationId))
            .limit(batchSize);
          for (const agent of agents) await endExternalConnection(tx, agent);
          if (agents.length)
            await tx.delete(externalAssistants).where(
              inArray(
                externalAssistants.userAgentId,
                agents.map((agent) => agent.id),
              ),
            );
          return agents.length;
        }),
      batchSize,
    );
  },
  // The organization's own conversations: replies, then roots, then the conversations.
  async ({ db, organizationId, batchSize }) => {
    const ownMessages = (replies: boolean) => sql`
      DELETE FROM messaging_messages WHERE id IN (
        SELECT m.id FROM messaging_conversations c
        JOIN messaging_messages m ON m.conversation_id = c.id
        WHERE c.organization_id = ${organizationId}
          AND m.thread_id IS ${replies ? sql`NOT NULL` : sql`NULL`}
        LIMIT ${batchSize})`;
    await drain(() => count(db, ownMessages(true)), batchSize);
    await drain(() => count(db, ownMessages(false)), batchSize);
  },
  async ({ db, organizationId, batchSize }) => {
    await drain(
      () =>
        count(
          db,
          deleteBatch(
            "messaging_conversations",
            sql`organization_id = ${organizationId}`,
            batchSize,
          ),
        ),
      batchSize,
    );
  },
  // A batch frees the entities that depended only on it, so run until a batch finds none.
  async ({ db, organizationId, batchSize }) => {
    // A retry after deletion or a pre-provisioning organization has no local tables.
    const name = workspaceSchemaName({ organizationId });
    const [bound] = await db.execute(sql`SELECT 1 FROM public.workspace_schemas
      WHERE organization_id = ${organizationId} AND schema_name = ${name}`);
    const workspace = bound
      ? sql`AND NOT EXISTS (SELECT FROM ${sql.identifier(name)}.tasks t
          WHERE t.organization_id = e.organization_id AND t.parent_task_entity_id = e.entity_id)`
      : sql``;
    await drain(() =>
      count(
        db,
        sql`DELETE FROM entities WHERE entity_id IN (${leafEntities(organizationId, batchSize, workspace)})`,
      ),
    );
  },
  async ({ db, organizationId, result, scheduled }) => {
    // Keep the deletion hint with the final commit, including when an operator bypasses Better Auth.
    const committed = await commit(db, async (tx) => {
      await tx.execute(
        sql`UPDATE "user" SET last_organization_id = NULL
          WHERE last_organization_id = ${organizationId}`,
      );
      await tx.execute(
        sql`UPDATE session SET active_organization_id = NULL
          WHERE active_organization_id = ${organizationId}`,
      );
      if (scheduled) await consumePurgeLease(tx, organizationId, scheduled);
      await tx.execute(sql`DELETE FROM organization WHERE id = ${organizationId}`);
      effectsFor(tx).hint({
        audience: realtimeKeys.organization(organizationId),
        domain: "organization",
      });
    });
    result.committed.push(committed);
  },
];

/**
 * Deletes an organization and everything that belongs to it, in bounded batches, and returns the
 * provider media and stored objects the caller must release. It is the only way to delete an
 * organization. People keep their accounts; their pointers to the organization are cleared.
 *
 * A run that stopped halfway finishes on the next run. The organization row goes last: until
 * then, a second run finds the remaining rows from it. A run after the end finds nothing.
 */
export async function purgeOrganization(
  db: DatabaseExecutor,
  organizationId: string,
  { batchSize = 500, analyticsRole, releaseMedia, scheduled }: PurgeOptions = {},
): Promise<OrganizationPurge> {
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0)
    throw new RangeError("Organization purge batch size must be a positive safe integer.");
  const run: PurgeRun = {
    db,
    analyticsRole,
    releaseMedia,
    scheduled,
    organizationId,
    batchSize,
    result: {
      committed: [],
      media: { providerSessionIds: [], turnUsernames: [] },
      objects: { keys: [], prefixes: organizationObjectPrefixes(organizationId) },
    },
  };
  const [prepare, ...deletes] = purgeSteps;
  if ((await prepare!(run)) === "absent") {
    if (scheduled) throw new PurgeStopped("busy");
    run.result.objects.keys.push(pictureObjectKey("organization-logo", organizationId));
    return run.result;
  }
  // Release provider media before opening the transaction. Only scheduled deletion
  // must roll back all batches when payment or another lease wins at the final write.
  async function remove(executor: DatabaseExecutor) {
    const pending = { ...run, db: executor };
    for (const step of deletes) await step(pending);
  }
  if (scheduled) await db.transaction(remove);
  else await remove(db);
  return run.result;
}
