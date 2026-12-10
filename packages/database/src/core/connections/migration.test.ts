// Temporary migration rehearsal. Remove after the rollout is verified.
import { createDatabase } from "../../client";
import { AccessDeniedError } from "../../errors";
import { createMessagingService } from "../../features/messaging/service";
import { migrateDatabase } from "../../migrations";
import * as schema from "../../schema";
import { discardEffects } from "../../testing/database/connection";
import { testDatabaseURL } from "../../testing/database/environment";
import { rejection } from "../../testing/rejection";
import { rootEntityValues } from "../entities/identity";
import { expect, test } from "bun:test";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

test("migration preserves legacy access, deduplicates both directions, and does not promote personal consent", async () => {
  const base = testDatabaseURL();
  const admin = postgres(base.href, { max: 1 });
  const name = `connection_migration_${crypto.randomUUID().replaceAll("-", "")}_test`;
  const temporary = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, "Temp", "opencode")
    : tmpdir();
  const directory = await mkdtemp(join(temporary, "connection-migration-"));
  const migrations = fileURLToPath(new URL("../../../migrations", import.meta.url));
  let connection: ReturnType<typeof createDatabase> | undefined;
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
    const url = new URL(base);
    url.pathname = `/${name}`;
    connection = createDatabase({ connectionString: url.href, maxConnections: 1 });
    const db = discardEffects(connection.db);
    await db.$client`SET client_min_messages TO WARNING`;
    // SAFETY: this is the checked-in Drizzle journal; rehearse the schema before connections.
    const journal = JSON.parse(
      await readFile(join(migrations, "meta", "_journal.json"), "utf8"),
    ) as {
      entries: { tag: string }[];
    };
    const connectionIndex = journal.entries.findIndex((entry) => entry.tag === "0020_messy_pixie");
    expect(connectionIndex).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, connectionIndex);
    await mkdir(join(directory, "meta"));
    await writeFile(join(directory, "meta", "_journal.json"), JSON.stringify(journal));
    for (const entry of journal.entries)
      await cp(join(migrations, `${entry.tag}.sql`), join(directory, `${entry.tag}.sql`));
    // Use the real Drizzle migrator on the previous schema, not a hand-built substitute.
    await migrate(connection.db, { migrationsFolder: directory });
    await db
      .insert(schema.organization)
      .values(["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase(), slug: id })));
    const people = ["a", "b", "c", "d"].map((id) => ({
      id: `user-${id}`,
      name: id,
      email: `${id}@example.com`,
      emailVerified: true,
    }));
    // Write only columns present before the operator-auth migration.
    for (const person of people)
      await db.$client`
        INSERT INTO "user" (id, name, email, email_verified)
        VALUES (${person.id}, ${person.name}, ${person.email}, ${person.emailVerified})
      `;
    await db.insert(schema.member).values(
      people.map((person, index) => ({
        id: `member-${index}`,
        organizationId: ["a", "b", "c", "d"][index]!,
        userId: person.id,
        role: "owner",
      })),
    );
    const actors = ["a", "b", "c", "d"].map((organizationId) => ({
      entityId: crypto.randomUUID(),
      organizationId,
      userId: `user-${organizationId}`,
      type: "human" as const,
    }));
    await db
      .insert(schema.entities)
      .values(
        actors.map((actor) => rootEntityValues(actor.organizationId, "actor", actor.entityId)),
      );
    // Later migrations add actor columns, so write the legacy rows by name.
    for (const actor of actors)
      await db.$client`
        INSERT INTO actors (entity_id, organization_id, type, user_id)
        VALUES (${actor.entityId}, ${actor.organizationId}, ${actor.type}, ${actor.userId})
      `;
    const channels = [
      { organizationId: "a", partner: "b", kind: "channel" as const },
      { organizationId: "a", partner: "b", kind: "channel" as const },
      { organizationId: "b", partner: "a", kind: "channel" as const },
      { organizationId: "a", partner: "c", kind: "dm" as const },
      { organizationId: "a", partner: "d", kind: "channel" as const },
    ].map((row) => ({ ...row, id: crypto.randomUUID() }));
    const approvedAt = new Date("2026-01-01T00:00:00Z");
    // Consent must be later than membership creation.
    const consentedAt = new Date();
    const disconnectedAt = new Date("2026-02-01T00:00:00Z");
    for (const channel of channels) {
      const disconnected = channel.partner === "d" || channel.id === channels[1]!.id;
      await db.insert(schema.messagingConversations).values({
        id: channel.id,
        organizationId: channel.organizationId,
        kind: channel.kind,
        name: "Legacy",
        private: true,
        createdBy: `user-${channel.organizationId}`,
      });
      await db.$client`
        INSERT INTO messaging_connections (conversation_id, organization_id, approved_by, approved_at, disconnected_at)
        VALUES (${channel.id}, ${channel.partner}, ${`user-${channel.partner}`}, ${approvedAt.toISOString()}, ${disconnected ? disconnectedAt.toISOString() : null})
      `;
      const actor = actors.find((person) => person.organizationId === channel.partner)!;
      // Later migrations add participant columns, so write and read the legacy rows by name.
      await db.$client`
        INSERT INTO messaging_participants (conversation_id, organization_id, actor_entity_id, actor_type, consented_at, left_at)
        VALUES (${channel.id}, ${actor.organizationId}, ${actor.entityId}, 'human', ${consentedAt.toISOString()}, ${disconnected ? disconnectedAt.toISOString() : null})
      `;
      await db.$client`
        INSERT INTO messaging_invitations (conversation_id, host_organization_id, sender_organization_id, inviter_id, email, purpose, target_organization_id, recipient_user_id, status, expires_at)
        VALUES (${channel.id}, ${channel.organizationId}, ${channel.organizationId}, ${`user-${channel.organizationId}`},
          ${`${channel.partner}@example.com`}, ${channel.kind === "dm" ? "person" : "organization"},
          ${channel.partner}, ${`user-${channel.partner}`}, 'accepted', now() + interval '7 days')
      `;
      // Later migrations add message columns, so write and read the legacy rows by name.
      await db.$client`
        INSERT INTO messaging_messages (conversation_id, author_organization_id, author_actor_entity_id, body)
        VALUES (${channel.id}, ${actor.organizationId}, ${actor.entityId}, 'Keep this history')
      `;
    }
    const legacyMessages = () =>
      db.$client`
        SELECT id, conversation_id, author_organization_id, author_actor_entity_id, body, created_at
        FROM messaging_messages ORDER BY id
      `;
    const legacyParticipants = () =>
      db.$client`
        SELECT conversation_id, organization_id, actor_entity_id, actor_type, consented_at, left_at
        FROM messaging_participants ORDER BY conversation_id, actor_entity_id
      `;
    const participantsBefore = await legacyParticipants();
    const messagesBefore = await legacyMessages();
    const pendingChannelId = crypto.randomUUID();
    await db.insert(schema.messagingConversations).values({
      id: pendingChannelId,
      organizationId: "a",
      kind: "channel",
      name: "Awaiting approval",
      private: true,
      createdBy: "user-a",
    });
    await db.$client`
      INSERT INTO messaging_invitations (conversation_id, host_organization_id, sender_organization_id, inviter_id, email, purpose, target_organization_id, status, expires_at)
      VALUES (${pendingChannelId}, 'a', 'a', 'user-a', 'd@example.com', 'organization', 'd', 'pending', now() + interval '7 days')
    `;
    await migrateDatabase(connection.db);
    const pairs = await db
      .select()
      .from(schema.organizationConnections)
      .orderBy(schema.organizationConnections.partnerOrganizationId);
    expect(
      pairs.map((pair) => [
        pair.organizationId,
        pair.partnerOrganizationId,
        pair.approval,
        pair.disconnectedAt,
      ]),
    ).toEqual([
      ["a", "b", "active", null],
      ["a", "c", "limited", null],
      ["a", "d", "limited", disconnectedAt],
    ]);
    expect(pairs.every((pair) => pair.createdAt.getTime() === approvedAt.getTime())).toBe(true);
    expect(await legacyParticipants()).toEqual(participantsBefore);
    expect(await legacyMessages()).toEqual(messagesBefore);
    const shares = await db.select().from(schema.messagingConnections);
    expect(shares).toHaveLength(5);
    expect(
      shares.find((share) => share.conversationId === channels[1]!.id)!.disconnectedAt,
    ).toEqual(disconnectedAt);
    expect(
      shares.every(
        (share) =>
          channels.find((channel) => channel.id === share.conversationId)?.organizationId ===
          share.hostOrganizationId,
      ),
    ).toBe(true);
    for (const channel of channels.filter(
      (row) => row.partner !== "d" && row.id !== channels[1]!.id,
    )) {
      const messages = await createMessagingService(db, {
        userId: `user-${channel.partner}`,
        organizationId: channel.partner,
      }).listMessages(channel.id);
      expect(messages.map((message) => message.body)).toEqual(["Keep this history"]);
    }
    expect(
      await rejection(
        createMessagingService(db, { userId: "user-d", organizationId: "d" }).listMessages(
          channels[4]!.id,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(
        createMessagingService(db, { userId: "user-b", organizationId: "b" }).listMessages(
          channels[1]!.id,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(
        createMessagingService(db, { userId: "user-d", organizationId: "d" }).listMessages(
          pendingChannelId,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(
        createMessagingService(db, { userId: "user-c", organizationId: "c" }).listMessages(
          channels[0]!.id,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    // The normal runner can safely encounter the already-applied migration.
    await migrateDatabase(connection.db);
    expect(await db.select().from(schema.organizationConnections)).toHaveLength(3);
  } finally {
    await connection?.close();
    await admin`DROP DATABASE IF EXISTS ${admin(name)} WITH (FORCE)`;
    await admin.end();
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
