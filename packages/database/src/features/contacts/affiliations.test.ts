import { realtimeKeys } from "@substrate/contracts/realtime";

import { workspaceContacts } from "../../core/contacts/workspace";
import { ActorRepositories } from "../../repositories";
import { actors } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { raceCommit } from "../../testing/locks";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const { companies, contactAffiliations } = workspaceContacts(f.orgA);
// Tests compare the whole history before and after a write, so both reads use one order.
const activityRows = () => f.db.select().from(entityActivity).orderBy(entityActivity.id);

async function records() {
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  const account = await a.companies.createCompany({ name: "Customer" });
  return {
    a,
    input: {
      contactEntityId: contact.entityId,
      companyEntityId: account.entityId,
      title: "Buyer",
      isPrimary: true,
    },
  };
}

propTest(
  "overlapping affiliation writes emit one activity per side for each real transition",
  { seed: 443, maxRuns: 6 },
  property(gen.bool(), gen.bool(), gen.bool(), async (isPrimary, changeTitle, changePrimary) => {
    const { a, input } = await records();
    const values = { ...input, isPrimary };
    const next = {
      ...values,
      title: changeTitle ? "Manager" : values.title,
      isPrimary: changePrimary ? !isPrimary : isPrimary,
    };
    const race = (second: typeof values) =>
      raceCommit(
        (tx) =>
          new ActorRepositories(tx, {
            organizationId: f.orgA,
            actorEntityId: f.alice,
          }).contacts.setAffiliation(values),
        () => a.contacts.setAffiliation(second),
      );
    await race(values);
    await race(next);
    expect(
      await f.db
        .select()
        .from(contactAffiliations)
        .where(eq(contactAffiliations.contactEntityId, input.contactEntityId)),
    ).toEqual([expect.objectContaining(next)]);
    for (const id of [input.contactEntityId, input.companyEntityId]) {
      const events = (await a.activity.list(id)).items.filter((row) =>
        row.changedFields.includes("affiliation"),
      );
      expect(events.map((row) => row.action)).toEqual(
        changeTitle || changePrimary ? ["updated", "context_linked"] : ["context_linked"],
      );
    }
  }),
);

test("affiliation writes batch guards and retain paired activities and hints", async () => {
  const { a, input } = await records();
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const counts: number[] = [];
  const measure = async <T>(work: () => Promise<T>) => {
    tracked.queries.length = 0;
    await work();
    counts.push(
      tracked.queries.filter((query) => !/^(begin|commit|rollback|savepoint|release)/i.test(query))
        .length,
    );
  };
  await measure(() => repos.contacts.setAffiliation(input));
  await measure(() =>
    repos.contacts.setAffiliation({ ...input, isPrimary: false, title: "Updated" }),
  );
  await measure(() =>
    repos.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId),
  );
  await measure(() =>
    repos.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId),
  );
  expect(await f.db.select().from(contactAffiliations)).toEqual([]);
  for (const [entityId, relatedEntityId] of [
    [input.contactEntityId, input.companyEntityId],
    [input.companyEntityId, input.contactEntityId],
  ]) {
    const events = (await a.activity.list(entityId!)).items.filter((row) =>
      row.changedFields.includes("affiliation"),
    );
    expect(events.map((row) => [row.action, row.relatedEntityId])).toEqual([
      ["context_unlinked", relatedEntityId],
      ["updated", relatedEntityId],
      ["context_linked", relatedEntityId],
    ]);
  }
  const result = await a.transaction((tx) => tx.contacts.setAffiliation(input));
  for (const id of [input.contactEntityId, input.companyEntityId])
    expect(result.hints).toContainEqual({
      audience: realtimeKeys.entity(f.orgA, id),
      domain: "records",
      entityId: id,
      entityType: id === input.contactEntityId ? "contact" : "company",
      location: null,
      aspects: ["detail", "activity", "related"],
    });
  expect(result.result).toMatchObject(input);
  expect(counts).toEqual([7, 5, 5, 3]);
});

test("primary selection resets the old primary without rewriting false rows", async () => {
  const { a, input } = await records();
  const accounts = await Promise.all(
    ["Other primary", "Not primary", "Also not primary"].map((name) =>
      a.companies.createCompany({ name }),
    ),
  );
  await f.db.insert(contactAffiliations).values(
    accounts.map((account, index) => ({
      organizationId: f.orgA,
      contactEntityId: input.contactEntityId,
      companyEntityId: account.entityId,
      isPrimary: index === 0,
      title: "Other",
    })),
  );
  const version = async () =>
    f.db.execute(sql`select xmin::text, ctid::text from ${contactAffiliations}
      where company_entity_id in (${accounts[1]!.entityId}, ${accounts[2]!.entityId})
      order by company_entity_id`);
  const before = await version();
  await a.contacts.setAffiliation(input);
  const events = await activityRows();
  await a.contacts.setAffiliation(input);
  expect(await version()).toEqual(before);
  const rows = await f.db.select().from(contactAffiliations);
  expect(rows.filter((row) => row.isPrimary).map((row) => row.companyEntityId)).toEqual([
    input.companyEntityId,
  ]);
  expect(await activityRows()).toEqual(events);
});

for (const archived of ["contact", "company"] as const) {
  test(`archived ${archived} denies set but permits removal`, async () => {
    const { a, input } = await records();
    await a.contacts.setAffiliation(input);
    if (archived === "contact") await a.contacts.archive(input.contactEntityId, true);
    else await a.companies.archiveCompany(input.companyEntityId, true);
    expect(await rejection(a.contacts.setAffiliation({ ...input, title: "Denied" }))).toMatchObject(
      {
        name: "ValidationError",
        message: "Restore the archived record first.",
      },
    );
    expect((await f.db.select().from(contactAffiliations))[0]).toMatchObject(input);
    await a.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
    expect(await f.db.select().from(contactAffiliations)).toEqual([]);
  });
}

test("a missing company retains its FK failure", async () => {
  const { a, input } = await records();
  expect(await a.contacts.setAffiliation(input)).toMatchObject(input);
  await a.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
  await f.db.delete(companies).where(eq(companies.entityId, input.companyEntityId));
  expect(await rejection(a.contacts.setAffiliation(input))).toMatchObject({
    cause: { code: "23503" },
  });
  await a.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
  expect(await f.db.select().from(contactAffiliations)).toEqual([]);
});

for (const invalid of [
  "swapped",
  "same contact",
  "same company",
  "cross org",
  "inactive",
] as const) {
  test(`affiliation set and removal reject ${invalid}`, async () => {
    const { a, input } = await records();
    await a.contacts.setAffiliation(input);
    const repos = a;
    let contactId = input.contactEntityId;
    let accountId = input.companyEntityId;
    if (invalid === "swapped") [contactId, accountId] = [accountId, contactId];
    if (invalid === "same contact") accountId = contactId;
    if (invalid === "same company") contactId = accountId;
    if (invalid === "cross org")
      accountId = (
        await f.forActor(f.outsider, f.orgB).companies.createCompany({ name: "Foreign" })
      ).entityId;
    if (invalid === "inactive")
      await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.alice));
    const before = await activityRows();
    for (const work of [
      () =>
        repos.contacts.setAffiliation({
          ...input,
          contactEntityId: contactId,
          companyEntityId: accountId,
        }),
      () => repos.contacts.removeAffiliation(contactId, accountId),
    ])
      expect(await rejection(work())).toMatchObject({ name: "AccessDeniedError" });
    expect((await f.db.select().from(contactAffiliations))[0]).toMatchObject(input);
    expect(await activityRows()).toEqual(before);
  });
}

test("affiliations are core: any member links contacts and companies", async () => {
  const { input } = await records();
  const bob = f.forActor(f.bob);
  expect(await bob.contacts.setAffiliation(input)).toMatchObject(input);
  expect((await bob.contacts.getContact(input.contactEntityId)).affiliations).toMatchObject([
    { company: { entityId: input.companyEntityId }, affiliation: { title: "Buyer" } },
  ]);
  expect((await bob.companies.getCompany(input.companyEntityId)).contacts).toMatchObject([
    { contact: { entityId: input.contactEntityId } },
  ]);
  await bob.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
  expect(await f.db.select().from(contactAffiliations)).toEqual([]);
});

test("caller rollback restores primary selection and paired activities", async () => {
  const { a, input } = await records();
  const other = await a.companies.createCompany({ name: "Other" });
  await a.contacts.setAffiliation(input);
  const before = await activityRows();
  expect(
    await rejection(
      a.transaction(async (tx) => {
        await tx.contacts.setAffiliation({ ...input, companyEntityId: other.entityId });
        await tx.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
        throw new Error("abort");
      }),
    ),
  ).toMatchObject({ message: "abort" });
  expect(await f.db.select().from(contactAffiliations)).toMatchObject([input]);
  expect(await activityRows()).toEqual(before);
});

test("concurrent primary selections leave one primary", async () => {
  const { a, input } = await records();
  const other = await a.companies.createCompany({ name: "Other" });
  const results = await Promise.allSettled([
    a.contacts.setAffiliation(input),
    a.contacts.setAffiliation({ ...input, companyEntityId: other.entityId }),
  ]);
  const applied = results.filter((result) => result.status === "fulfilled").length;
  expect(applied).toBeGreaterThanOrEqual(1);
  for (const result of results)
    if (result.status === "rejected")
      expect(result.reason).toMatchObject({
        name: "ConflictError",
        message: "The primary affiliation changed. Reload and try again.",
      });
  const rows = await f.db.select().from(contactAffiliations);
  expect(rows).toHaveLength(applied);
  expect(rows.filter((row) => row.isPrimary)).toHaveLength(1);
  const linked = (await a.activity.list(input.contactEntityId)).items.filter(
    (row) => row.action === "context_linked",
  );
  expect(linked).toHaveLength(applied);
});
