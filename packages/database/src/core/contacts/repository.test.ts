import { AccessDeniedError, ValidationError } from "../../errors";
import { ActorRepositories } from "../../repositories";
import { actors, entities, entityGrants } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { rejection } from "../../testing/rejection";
import { rootEntityValues } from "../entities/identity";
import { RepositoryContext } from "../repository-context";
import { contactRepository } from "./repository";
import { workspaceContacts } from "./workspace";
import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

describe("contacts and transactions", () => {
  test.each(["profile", "header"] as const)(
    "concurrent identical %s changes report only one contact update",
    async (kind) => {
      const repo = contactRepository(
        new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
      );
      const contact = await repo.create({ displayName: "Customer", notes: "Original" });
      const fields = kind === "profile" ? { notes: "Changed" } : { displayName: "Renamed" };
      const results = await Promise.all([
        repo.updateChanged(contact.entityId, fields),
        repo.updateChanged(contact.entityId, fields),
      ]);
      expect(results.filter((result) => result !== null)).toHaveLength(1);
      expect(results.filter((result) => result === null)).toHaveLength(1);
      expect(await repo.get(contact.entityId)).toMatchObject({
        displayName: kind === "header" ? "Renamed" : "Customer",
        notes: kind === "profile" ? "Changed" : "Original",
      });
    },
  );

  test("creates a typed contact, registry record, and owner access together", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Customer" });
    expect(contact.organizationId).toBe(f.orgA);
    expect((await repo.entities.get(contact.entityId)).entityType).toBe("contact");
    expect(await f.accessLevel(f.alice, contact.entityId)).toBe("owner");
    expect((await repo.contacts.get(contact.entityId)).displayName).toBe("Customer");
  });

  test("does not let caller-supplied extra properties override trusted fields", async () => {
    const input = {
      displayName: "Customer",
      organizationId: f.orgB,
      entityId: crypto.randomUUID(),
    };
    const contact = await f.forActor(f.alice).contacts.create(input);
    expect(contact.organizationId).toBe(f.orgA);
    expect(contact.entityId).not.toBe(input.entityId);
  });

  test("rejects blank names without leaving an orphan entity or grant", async () => {
    const before = await f.db.select().from(entities);
    const grantsBefore = await f.db.select().from(entityGrants);
    await rejection(f.forActor(f.alice).contacts.create({ displayName: "  " }));
    expect(await f.db.select().from(entities)).toHaveLength(before.length);
    expect(await f.db.select().from(entityGrants)).toHaveLength(grantsBefore.length);
  });

  test("rolls back multiple repository operations as one transaction", async () => {
    const before = await f.db.select().from(entities);
    expect(
      await rejection(
        f.forActor(f.alice).transaction(async (tx) => {
          await tx.contacts.create({ displayName: "Rolled back" });
          throw new Error("abort");
        }),
      ),
    ).toMatchObject({ message: expect.stringContaining("abort") });
    expect(await f.db.select().from(entities)).toHaveLength(before.length);
    expect(await f.forActor(f.alice).contacts.list()).toEqual([]);
  });

  test("commits a transaction with links between its new entities", async () => {
    const { result: ids } = await f.forActor(f.alice).transaction(async (tx) => {
      const a = await tx.contacts.create({ displayName: "One" });
      const b = await tx.contacts.create({ displayName: "Two" });
      await tx.links.create({ entityId: a.entityId, otherEntityId: b.entityId });
      return [a.entityId, b.entityId];
    });
    expect(await f.forActor(f.alice).contacts.list()).toHaveLength(2);
    const [link] = await f.forActor(f.alice).links.list(ids[0]!);
    expect([link?.sourceEntityId, link?.targetEntityId]).toEqual([...ids].sort());
  });

  test("profile and detail enforce the same access rules, including after revocation", async () => {
    const contact = await f.forActor(f.alice).contacts.create({ displayName: "Customer" });
    await f.forActor(f.alice).contacts.addIdentifier(contact.entityId, {
      type: "email",
      value: "customer@example.com",
    });
    const bob = f.forActor(f.bob);
    const profile = await bob.contacts.get(contact.entityId);
    expect(profile).toMatchObject({
      entityId: contact.entityId,
      displayName: "Customer",
    });
    const detail = await bob.contacts.getDetail(contact.entityId);
    expect(detail.profile).toEqual(profile);
    expect(detail.identifiers).toMatchObject([{ value: "customer@example.com" }]);
    await readBaseline("contact profile", () => bob.contacts.get(contact.entityId), profile);
    await readBaseline(
      "contact detail, one email",
      () => bob.contacts.getDetail(contact.entityId),
      detail,
    );

    const missingProfile = crypto.randomUUID();
    await f.db.insert(entities).values(rootEntityValues(f.orgA, "contact", missingProfile));
    const deleted = await f.forActor(f.alice).contacts.create({ displayName: "Deleted" });
    await f.forActor(f.alice).entities.softDelete(deleted.entityId);
    const denied = [
      [f.forActor(f.outsider, f.orgB), contact.entityId],
      [f.forActor(f.alice), missingProfile],
      [f.forActor(f.alice), deleted.entityId],
      [f.forActor(f.alice), f.bob],
    ] as const;
    for (const [repos, id] of denied) {
      expect(await rejection(repos.contacts.get(id))).toBeInstanceOf(AccessDeniedError);
      expect(await rejection(repos.contacts.getDetail(id))).toBeInstanceOf(AccessDeniedError);
    }
    await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
    expect(await rejection(bob.contacts.get(contact.entityId))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(bob.contacts.getDetail(contact.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
  });

  test("contact detail skips identifiers belonging to other contacts", async () => {
    const { contactIdentifiers } = workspaceContacts(f.orgA);
    const owner = f.forActor(f.alice);
    const target = await owner.contacts.create({ displayName: "Buyer" });
    const other = await owner.contacts.create({ displayName: "Other" });
    await owner.contacts.addIdentifier(target.entityId, {
      type: "email",
      value: "buyer@example.com",
    });
    await f.db
      .execute(sql`insert into ${contactIdentifiers} (organization_id, contact_entity_id, type, value)
      select ${f.orgA}, ${other.entityId}::uuid, 'email', n || '@example.com' from generate_series(1, 1000) n`);
    await f.db.execute(sql`analyze ${contactIdentifiers}`);
    const recorded = recordQueries();
    const reader = new ActorRepositories(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const detail = await reader.contacts.getDetail(target.entityId);
    expect(detail.identifiers.map((item) => item.value)).toEqual(["buyer@example.com"]);
    let visited = 0;
    for (const [index, query] of recorded.queries.entries()) {
      const plan = await explainAnalyze(query, recorded.parameters[index]!);
      visited += rowsVisited(plan, (node) => node["Relation Name"] === "contact_identifiers");
    }
    expect(visited).toBeGreaterThan(0);
    expect(visited).toBeLessThan(10);
  });

  test("pagination is bounded and ordered consistently", async () => {
    const repo = f.forActor(f.alice);
    await repo.contacts.create({ displayName: "One" });
    await repo.contacts.create({ displayName: "Two" });
    const first = await repo.contacts.list({ limit: 1 });
    const second = await repo.contacts.list({ limit: 1, afterEntityId: first[0]!.entityId });
    expect(second).toHaveLength(1);
    expect(second[0]!.entityId).not.toBe(first[0]!.entityId);
    await rejection(repo.contacts.list({ limit: 1001 }));
    expect(await rejection(repo.contacts.list({ afterEntityId: "not-a-uuid" }))).toBeInstanceOf(
      ValidationError,
    );
    expect(
      await rejection(repo.contacts.listContacts({ afterEntityId: "not-a-uuid" })),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        repo.contacts.findByIdentifier(
          { type: "email", value: "a@example.com" },
          { afterEntityId: "not-a-uuid" },
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  });
});
