import { STORAGE_BYTES_PER_MEMBER, type FilePurpose } from "@substrate/contracts/files/input";

import { AccessDeniedError, StorageQuotaExceededError } from "../../errors";
import { testDatabase } from "../../testing/database/connection";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited, type PlanNode } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { organizationBilling } from "../billing/schema";
import { invitation, member } from "../organizations/schema";
import { createStorageRepository } from "./repository";
import { organizationStorage, storedFiles } from "./schema";
import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";

const f = setupDatabase();
const GiB = 1024 ** 3;
const alice = () => ({ userId: "alice", organizationId: f.orgA });

async function upload(
  repo: ReturnType<typeof createStorageRepository>,
  scope: { userId: string; organizationId: string | null },
  size: number,
  purpose: FilePurpose = "file",
) {
  const id = crypto.randomUUID();
  const contentType = purpose === "file" ? "text/plain" : "image/webp";
  await repo.createUpload(
    scope,
    { purpose, filename: "a.txt", contentType, size },
    id,
    new Date(Date.now() + 60_000),
  );
  return {
    id,
    complete: () =>
      repo.complete(scope, id, {
        objectKey: `objects/${id}`,
        contentType,
        size,
        sha256: "a".repeat(64),
      }),
  };
}

/** Fixture setup: the organization already stores this many bytes. */
async function setUsed(organizationId: string, usedBytes: number) {
  await f.db
    .insert(organizationStorage)
    .values({ organizationId, usedBytes })
    .onConflictDoUpdate({ target: organizationStorage.organizationId, set: { usedBytes } });
}

const usedBytes = async (organizationId: string) =>
  (
    await f.db
      .select({ usedBytes: organizationStorage.usedBytes })
      .from(organizationStorage)
      .where(eq(organizationStorage.organizationId, organizationId))
  )[0]?.usedBytes ?? 0;

describe("organization storage quota", () => {
  test("trial and paid uploads have different ceilings but share the same member quota", async () => {
    const repo = createStorageRepository(f.db);
    const trial = 100 * 1024 ** 2;
    await (await upload(repo, alice(), trial)).complete();
    expect(await rejection(upload(repo, alice(), trial + 1))).toMatchObject({
      message: expect.stringContaining("100 MiB"),
    });
    await f.db
      .insert(organizationBilling)
      .values({ organizationId: f.orgA, subscriptionStatus: "active", trialEndsAt: new Date(0) })
      .onConflictDoUpdate({
        target: organizationBilling.organizationId,
        set: { subscriptionStatus: "active" },
      });
    await (await upload(repo, alice(), GiB)).complete();
    expect(await rejection(upload(repo, alice(), GiB + 1))).toMatchObject({
      message: expect.stringContaining("1 GiB"),
    });
    expect(await repo.usage(alice())).toEqual({ usedBytes: trial + GiB, quotaBytes: 20 * GiB });
    const pending = await upload(repo, alice(), GiB);
    await f.db
      .update(organizationBilling)
      .set({ subscriptionStatus: null, trialEndsAt: new Date(0) })
      .where(eq(organizationBilling.organizationId, f.orgA));
    expect(await rejection(pending.complete())).toMatchObject({ name: "BillingRequiredError" });
    expect(await rejection(upload(repo, alice(), 1))).toMatchObject({
      name: "BillingRequiredError",
    });
  });
  test("the quota is 10 GiB per member; invitations add nothing", async () => {
    const repo = createStorageRepository(f.db);
    expect(STORAGE_BYTES_PER_MEMBER).toBe(10 * GiB);
    expect(await repo.usage(alice())).toEqual({ usedBytes: 0, quotaBytes: 20 * GiB });
    expect(await repo.usage({ userId: "outsider", organizationId: f.orgB })).toEqual({
      usedBytes: 0,
      quotaBytes: 10 * GiB,
    });
    await f.db.insert(invitation).values({
      id: "invite",
      organizationId: f.orgA,
      email: "new@example.com",
      role: "member",
      status: "pending",
      expiresAt: new Date(Date.now() + 60_000),
      inviterId: "alice",
    });
    expect((await repo.usage(alice())).quotaBytes).toBe(20 * GiB);
  });

  test("completed organization files count; user-owned avatars count toward no organization", async () => {
    const repo = createStorageRepository(f.db);
    await (await upload(repo, alice(), 300)).complete();
    await (await upload(repo, alice(), 200, "organization-logo")).complete();
    await (await upload(repo, { userId: "alice", organizationId: null }, 700, "avatar")).complete();
    await (
      await upload(repo, { userId: "alice", organizationId: f.orgA }, 900, "avatar")
    ).complete();
    expect((await repo.usage(alice())).usedBytes).toBe(500);
    const [sum] = await f.db
      .select({ bytes: sql<string>`sum(${storedFiles.size})` })
      .from(storedFiles)
      .where(eq(storedFiles.organizationId, f.orgA));
    expect(Number(sum!.bytes)).toBe(500);
  });

  test("a file that ends exactly at the quota is accepted; one byte more is rejected", async () => {
    const repo = createStorageRepository(f.db);
    await setUsed(f.orgA, 20 * GiB - 10);
    expect(await rejection(upload(repo, alice(), 11))).toBeInstanceOf(StorageQuotaExceededError);
    const fits = await upload(repo, alice(), 10);
    await fits.complete();
    expect(await usedBytes(f.orgA)).toBe(20 * GiB);
    expect(await rejection(upload(repo, alice(), 1))).toBeInstanceOf(StorageQuotaExceededError);
  });

  test("completion checks the quota again and stores nothing that does not fit", async () => {
    const { db, queries } = recordQueries();
    const repo = createStorageRepository(db);
    const late = await upload(repo, alice(), 10);
    // Other uploads filled the organization after this ticket was signed.
    await setUsed(f.orgA, 20 * GiB - 9);
    queries.length = 0;
    const error = await rejection(late.complete());
    expect(error).toBeInstanceOf(StorageQuotaExceededError);
    expect(error).toMatchObject({ quotaBytes: 20 * GiB });
    expect(queries.filter((query) => query.includes('"organization_storage"'))).toHaveLength(1);
    expect(await f.db.select().from(storedFiles).where(eq(storedFiles.id, late.id))).toEqual([]);
    expect(await usedBytes(f.orgA)).toBe(20 * GiB - 9);
  });

  test("the uploader's own unfinished uploads count toward a new ticket", async () => {
    const repo = createStorageRepository(f.db);
    await setUsed(f.orgA, 20 * GiB - 10);
    const pending = await upload(repo, alice(), 6);
    expect(await rejection(upload(repo, alice(), 5))).toBeInstanceOf(StorageQuotaExceededError);
    await upload(repo, alice(), 4);
    // A finished upload counts once, through the counter.
    await pending.complete();
    expect(await usedBytes(f.orgA)).toBe(20 * GiB - 4);
  });

  test("parallel completions cannot pass the quota together", async () => {
    const repo = createStorageRepository(f.db);
    await setUsed(f.orgA, 20 * GiB - 15);
    const uploads = await Promise.all([1, 2, 3].map(() => upload(repo, alice(), 5)));
    await setUsed(f.orgA, 20 * GiB - 10);
    const results = await Promise.allSettled(uploads.map((item) => item.complete()));
    const rejected = results.filter((result) => result.status === "rejected");
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(StorageQuotaExceededError);
    expect(await usedBytes(f.orgA)).toBe(20 * GiB);
  });

  test("a removed member shrinks the quota: new uploads stop, stored files stay readable", async () => {
    const repo = createStorageRepository(f.db);
    const kept = await (await upload(repo, alice(), 100)).complete();
    await setUsed(f.orgA, 15 * GiB);
    await f.db.delete(member).where(eq(member.id, "bob-a"));
    expect(await repo.usage(alice())).toEqual({ usedBytes: 15 * GiB, quotaBytes: 10 * GiB });
    expect(await rejection(upload(repo, alice(), 1))).toBeInstanceOf(StorageQuotaExceededError);
    expect((await repo.getReadable(alice(), kept.id))?.id).toBe(kept.id);
    expect(await f.db.select().from(storedFiles).where(eq(storedFiles.id, kept.id))).toHaveLength(
      1,
    );
  });

  test("deleting and pruning files gives their bytes back", async () => {
    const repo = createStorageRepository(f.db);
    const deleted = await (await upload(repo, alice(), 300)).complete();
    const pruned = await (await upload(repo, alice(), 200)).complete();
    await (await upload(repo, { userId: "outsider", organizationId: f.orgB }, 50)).complete();
    expect(await usedBytes(f.orgA)).toBe(500);
    await repo.deleteFile(alice(), deleted.id);
    expect(await usedBytes(f.orgA)).toBe(200);
    await f.db
      .update(storedFiles)
      .set({ createdAt: new Date(0) })
      .where(eq(storedFiles.id, pruned.id));
    await repo.pruneUnusedFiles(new Date(Date.now() - 60_000));
    expect(await usedBytes(f.orgA)).toBe(0);
    // The other organization's file is newer than the cutoff, so its bytes stay.
    expect(await usedBytes(f.orgB)).toBe(50);
  });

  test("one prune batch over several organizations returns each organization's bytes", async () => {
    const repo = createStorageRepository(f.db);
    for (const scope of [alice(), alice(), { userId: "outsider", organizationId: f.orgB }])
      await (await upload(repo, scope, 40)).complete();
    await f.db.update(storedFiles).set({ createdAt: new Date(0) });
    await repo.pruneUnusedFiles(new Date());
    expect(await usedBytes(f.orgA)).toBe(0);
    expect(await usedBytes(f.orgB)).toBe(0);
  });

  test("organizations are isolated: usage is for members only and counts only its own files", async () => {
    const repo = createStorageRepository(f.db);
    await (await upload(repo, alice(), 70)).complete();
    expect((await repo.usage({ userId: "outsider", organizationId: f.orgB })).usedBytes).toBe(0);
    expect(
      await rejection(repo.usage({ userId: "outsider", organizationId: f.orgA })),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(repo.usage({ userId: "alice", organizationId: null }))).toBeInstanceOf(
      AccessDeniedError,
    );
    // A full organization does not block another one.
    await setUsed(f.orgB, 10 * GiB);
    await (await upload(repo, alice(), 5)).complete();
    expect(await usedBytes(f.orgA)).toBe(75);
  });

  test("the counter goes with its organization", async () => {
    const repo = createStorageRepository(f.db);
    await (await upload(repo, alice(), 70)).complete();
    await f.db.execute(sql`DELETE FROM organization WHERE id = ${f.orgA}`);
    expect(
      await f.db
        .select()
        .from(organizationStorage)
        .where(eq(organizationStorage.organizationId, f.orgA)),
    ).toEqual([]);
  });
});

test("the migration starts each counter at the bytes of the organization's files", async () => {
  const migration = readFileSync(
    new URL("../../../migrations/0050_organization_billing.sql", import.meta.url),
    "utf8",
  );
  const backfill = migration
    .split("--> statement-breakpoint")
    .find((statement) => statement.includes('INSERT INTO "organization_storage"'));
  expect(backfill).toBeDefined();
  const file = (organizationId: string | null, size: number): typeof storedFiles.$inferInsert => ({
    id: crypto.randomUUID(),
    organizationId,
    ownerUserId: organizationId ? null : "alice",
    uploadedBy: "alice",
    purpose: organizationId ? "file" : "avatar",
    filename: "a.webp",
    contentType: "image/webp",
    size,
    objectKey: `objects/${crypto.randomUUID()}`,
    sha256: "a".repeat(64),
  });
  // Files stored before the counter existed.
  await f.db
    .insert(storedFiles)
    .values([file(f.orgA, 300), file(f.orgA, 200), file(f.orgB, 70), file(null, 900)]);
  await f.db.delete(organizationStorage);
  await f.db.execute(sql.raw(backfill!));
  expect(
    await f.db.select().from(organizationStorage).orderBy(organizationStorage.organizationId),
  ).toEqual([
    { organizationId: f.orgA, usedBytes: 500 },
    { organizationId: f.orgB, usedBytes: 70 },
  ]);
});

describe("quota work per upload", () => {
  test("upload tickets probe stored files by index and quota reads stay bounded", async () => {
    const visited: number[] = [];
    // 1,000 stored files in the organization, then 5,000.
    for (const added of [1_000, 4_000]) {
      await f.db.execute(sql`
        INSERT INTO stored_files (id, organization_id, purpose, filename, content_type, size, object_key, sha256)
        SELECT gen_random_uuid(), ${f.orgA}, 'file', 'old.txt', 'text/plain', 1000, 'objects/' || gen_random_uuid()::text, 'x'
        FROM generate_series(1, ${added}::int)`);
      await f.db.execute(sql`ANALYZE stored_files`);
      const recorded = recordQueries();
      const item = await upload(createStorageRepository(recorded.db), alice(), 5);
      // Pending uploads and charged bytes must come from the same snapshot.
      expect(recorded.queries.length).toBeLessThanOrEqual(4);
      const ticketCount = recorded.queries.length;
      const fileRead = /\b(?:from|join) "stored_files"/i;
      const probes = recorded.queries.filter((query) => fileRead.test(query));
      expect(probes).toHaveLength(1);
      const probe = probes[0]!;
      expect(probe).toContain('"organization_storage"');
      expect(probe.trimStart()).toMatch(/^select /i);
      const plan = await explainAnalyze(
        probe,
        recorded.parameters[recorded.queries.indexOf(probe)]!,
      );
      const files = planNodes(plan).filter((node) => node["Relation Name"] === "stored_files");
      expect(files).toHaveLength(1);
      expect(files[0]!["Node Type"]).toMatch(/^Index (Only )?Scan$/);
      expect(
        rowsVisited(plan, (node) => node["Relation Name"] === "stored_files"),
      ).toBeLessThanOrEqual(1);
      await item.complete();
      // Completion: upload, membership, file insert, deletion check, counter charge.
      expect(recorded.queries.length - ticketCount).toBeLessThanOrEqual(5);
      const reads = recordQueries();
      await createStorageRepository(reads.db).usage(alice());
      expect(reads.queries).toHaveLength(1);
      visited.push(rowsVisited(await explainIndexed(reads.queries[0]!, reads.parameters[0]!)));
      expect(
        [...recorded.queries.slice(ticketCount), ...reads.queries].filter((query) =>
          fileRead.test(query),
        ),
      ).toEqual([]);
    }
    // 4,000 more stored files in the organization add no rows to the usage read: the counter row,
    // the two members it counts and the reader's membership, with their plan nodes.
    expect(visited).toEqual([6, 6]);
  });
});

/**
 * `EXPLAIN ANALYZE` with index paths only. On these small tables the planner picks seq, bitmap or
 * index scans from their statistics, and each shape counts a different number of rows. Every test
 * reset rewrites `member`, so in a full run autovacuum re-analyzes it at times no test controls,
 * and the shape could change between two measurements. Index paths are also the plan at scale.
 */
async function explainIndexed(query: string, parameters: unknown[]) {
  return testDatabase.$client.begin(async (tx) => {
    await tx.unsafe("SET LOCAL enable_seqscan = off");
    await tx.unsafe("SET LOCAL enable_bitmapscan = off");
    // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
    const [row] = await tx.unsafe(`EXPLAIN (ANALYZE, FORMAT JSON) ${query}`, parameters as never[]);
    // SAFETY: EXPLAIN (FORMAT JSON) returns one row whose plan has the PlanNode fields.
    return row!["QUERY PLAN"][0].Plan as PlanNode;
  });
}
