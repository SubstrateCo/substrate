import { createActor } from "../../core/actors/provisioning/provisioning";
import { commit } from "../../core/effects";
import { ActorRepositories } from "../../repositories";
import { entityActivity, member, messageEntityReferences } from "../../schema";
import { discardEffects } from "../../testing/database/connection";
import { setupDatabase } from "../../testing/database/database";
import { setupPurgeRuntime } from "../../testing/purge-runtime";
import { rejection } from "../../testing/rejection";
import { createMeetingRepository, finishMeetingCleanup } from "../meetings/repository";
import { meetingUsageSessions } from "../meetings/usage.schema";
import { createMessagingService } from "../messaging/service";
import { inspectRuntime, verifyWorkspaceRuntime } from "./runtime-readiness";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const runtime = setupPurgeRuntime();

test("statement statistics must be private on both views and functions", async () => {
  const rollback = new Error("discard extension");
  const result = await rejection(
    f.db.transaction(async (tx) => {
      await tx.execute(sql`CREATE EXTENSION pg_stat_statements`);
      expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
      await tx.execute(
        sql`REVOKE SELECT ON public.pg_stat_statements, public.pg_stat_statements_info FROM PUBLIC`,
      );
      expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
      await tx.execute(sql`REVOKE EXECUTE ON FUNCTION public.pg_stat_statements(boolean),
      public.pg_stat_statements_info() FROM PUBLIC`);
      expect((await inspectRuntime(tx, "owner")).status).toBe("configured");
      await tx.execute(sql`GRANT SELECT ON public.pg_stat_statements TO PUBLIC`);
      expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
      throw rollback;
    }),
  );
  if (result !== rollback) throw result;
});

test("restricted media attachment uses database defaults and permits session cleanup", async () => {
  await f.verifyEmails();
  const { db } = runtime();
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "Call" });
  const meetings = createMeetingRepository(discardEffects(db), {
    userId: "alice",
    organizationId: f.orgA,
  });
  const joined = await meetings.join(channel.id);
  const reserved = await meetings.reserve(
    {
      organizationId: f.orgA,
      conversationId: channel.id,
      callId: joined.snapshot.call!.id,
      participantId: joined.participantId,
    },
    "connect",
    undefined,
    "receive",
  );
  await meetings.attachSession(reserved.connection.id, reserved.operationId, "session", "app");
  const [session] = await f.db.select().from(meetingUsageSessions);
  expect(session).toMatchObject({
    sessionId: "session",
    appId: "app",
    organizationId: f.orgA,
    endedAt: null,
  });
  expect(session?.createdAt).toBeInstanceOf(Date);
  await finishMeetingCleanup(db, reserved.connection.id, [], true);
  expect((await f.db.select().from(meetingUsageSessions))[0]?.endedAt).toBeInstanceOf(Date);
});

test("only the configured collector can hold the analytics grants alongside the API", async () => {
  const previous = process.env.MEETING_ANALYTICS_ROLE;
  const name = `analytics_${crypto.randomUUID().replaceAll("-", "")}`;
  const collector = sql.identifier(name);
  const other = sql.identifier(`${name}_other`);
  const rollback = new Error("discard analytics roles");
  try {
    const result = await rejection(
      f.db.transaction(async (tx) => {
        await tx.execute(sql`CREATE ROLE ${collector} LOGIN`);
        await tx.execute(sql`CREATE ROLE ${other} LOGIN`);
        process.env.MEETING_ANALYTICS_ROLE = name;
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(sql`GRANT USAGE ON SCHEMA public TO ${collector}`);
        const [database] = await tx.execute<{ name: string }>(
          sql`SELECT current_database() AS name`,
        );
        await tx.execute(
          sql`GRANT CONNECT ON DATABASE ${sql.identifier(database!.name)} TO ${collector}`,
        );
        await tx.execute(sql`GRANT SELECT (id) ON public.organization TO ${collector}`);
        await tx.execute(sql`GRANT SELECT (session_id, organization_id, app_id, created_at, ended_at),
        DELETE ON public.meeting_usage_sessions TO ${collector}`);
        await tx.execute(sql`GRANT SELECT (account_id, app_id, turn_key_id, next_day, lease_id, lease_until),
        INSERT (account_id, app_id, turn_key_id, next_day), UPDATE (next_day, lease_id, lease_until)
        ON public.meeting_usage_sources TO ${collector}`);
        delete process.env.MEETING_ANALYTICS_ROLE;
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        process.env.MEETING_ANALYTICS_ROLE = `${name}_other`;
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        process.env.MEETING_ANALYTICS_ROLE = name;
        expect((await inspectRuntime(tx, "owner")).status).toBe("configured");
        await tx.execute(sql`SET LOCAL ROLE ${runtime().role}`);
        expect((await verifyWorkspaceRuntime(tx, f.orgA)).status).toBe("safe");
        delete process.env.MEETING_ANALYTICS_ROLE;
        expect((await verifyWorkspaceRuntime(tx, f.orgA)).status).toBe("unsafe");
        process.env.MEETING_ANALYTICS_ROLE = name;
        await tx.execute(sql`RESET ROLE`);
        await tx.execute(
          sql`REVOKE UPDATE (next_day) ON public.meeting_usage_sources FROM ${collector}`,
        );
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(
          sql`GRANT UPDATE (next_day) ON public.meeting_usage_sources TO ${collector}`,
        );
        await tx.execute(
          sql`GRANT SELECT (id) ON public.organization TO ${collector} WITH GRANT OPTION`,
        );
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(
          sql`REVOKE GRANT OPTION FOR SELECT (id) ON public.organization FROM ${collector}`,
        );
        await tx.execute(sql`ALTER ROLE ${collector} CREATEDB`);
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(sql`ALTER ROLE ${collector} NOCREATEDB`);
        await tx.execute(sql`GRANT SELECT ON drizzle.__drizzle_migrations TO ${collector}`);
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(sql`REVOKE SELECT ON drizzle.__drizzle_migrations FROM ${collector}`);
        await tx.execute(sql`GRANT SELECT (id) ON public.organization TO ${other}`);
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(sql`REVOKE SELECT (id) ON public.organization FROM ${other}`);
        await tx.execute(sql`GRANT SELECT (name) ON public.organization TO ${collector}`);
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        await tx.execute(sql`REVOKE SELECT (name) ON public.organization FROM ${collector}`);
        expect((await inspectRuntime(tx, "owner")).status).toBe("configured");
        await tx.execute(sql`GRANT ${collector} TO ${other}`);
        expect((await inspectRuntime(tx, "owner")).status).toBe("unsafe");
        throw rollback;
      }),
    );
    if (result !== rollback) throw result;
  } finally {
    if (previous === undefined) delete process.env.MEETING_ANALYTICS_ROLE;
    else process.env.MEETING_ANALYTICS_ROLE = previous;
  }
});

test("readiness rejects missing application writes and excess privileges", async () => {
  const { role } = runtime();
  expect((await inspectRuntime(f.db, "owner")).status).toBe("configured");
  for (const change of [
    sql`REVOKE INSERT ON public.actors FROM ${role}`,
    sql`REVOKE UPDATE ON public.entity_grants FROM ${role}`,
    sql`REVOKE INSERT ON public.entity_links FROM ${role}`,
    sql`REVOKE INSERT ON public.entity_activity FROM ${role}`,
    sql`REVOKE INSERT ON public.messaging_messages FROM ${role}`,
    sql`REVOKE DELETE ON public.object_extension_references FROM ${role}`,
    sql`REVOKE UPDATE (ended_at) ON public.meeting_usage_sessions FROM ${role}`,
    sql`REVOKE INSERT (app_id) ON public.meeting_usage_sessions FROM ${role}`,
    sql`REVOKE SELECT (session_id) ON public.meeting_usage_sessions FROM ${role}`,
    sql`GRANT UPDATE ON public.meeting_usage_sources TO ${role}`,
    sql`GRANT SELECT ON public.meeting_usage_sessions TO ${role}`,
    sql`GRANT UPDATE (entity_id) ON public.entities TO ${role}`,
    sql`GRANT TRIGGER ON public.entity_links TO ${role}`,
    sql`GRANT SELECT ON public.messaging_messages TO ${role} WITH GRANT OPTION`,
  ]) {
    const rollback = new Error("restore grants");
    expect(
      await rejection(
        f.db.transaction(async (sp) => {
          await sp.execute(change);
          await sp.execute(sql`SET LOCAL ROLE ${role}`);
          expect((await inspectRuntime(sp, "runtime")).status).toBe("unsafe");
          throw rollback;
        }),
      ),
    ).toBe(rollback);
  }
});

test("restricted role provisions actors, writes linked records and mentions tasks in chat", async () => {
  await f.verifyEmails();
  const organizationId = f.orgA;
  const userId = "outsider";
  const { db } = runtime();
  expect((await inspectRuntime(db, "runtime")).status).toBe("configured");
  await db.insert(member).values({ id: "new-member", organizationId, userId });
  const actor = await createActor(db, { organizationId, userId, type: "human" });
  await commit(db, async (tx) => {
    const repos = new ActorRepositories(tx, { organizationId, actorEntityId: actor.entityId });
    const project = await repos.projects.create({ name: "Launch" });
    const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Check" });
    const contact = await repos.contacts.create({ displayName: "Customer" });
    await repos.links.create({ entityId: task.entityId, otherEntityId: contact.entityId });
    expect(await repos.links.list(task.entityId)).toHaveLength(1);
    expect(
      await tx.select().from(entityActivity).where(eq(entityActivity.entityId, task.entityId)),
    ).not.toHaveLength(0);
    const chat = createMessagingService(tx, { organizationId, userId });
    const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
    const sent = await chat.sendMessage(channel.id, `@[task:${task.entityId}]`);
    expect(
      await tx
        .select()
        .from(messageEntityReferences)
        .where(eq(messageEntityReferences.messageId, sent.id)),
    ).toMatchObject([{ entityId: task.entityId, purpose: "mention" }]);
  });
});
