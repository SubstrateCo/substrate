import { createEvalDatabase } from "./database.ts";
import { enable, seedVendors } from "./seeds.ts";
import { seedWorld } from "./world.ts";
import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

test("fixture sources use reserved sample addresses and contain no personal paths or common secret formats", async () => {
  const scenarios = join(import.meta.dirname, "../scenarios");
  const files = [
    join(import.meta.dirname, "world.ts"),
    join(import.meta.dirname, "seeds.ts"),
    join(import.meta.dirname, "../scenarios.ts"),
    ...(await readdir(scenarios))
      .filter((file) => file.endsWith(".ts"))
      .map((file) => join(scenarios, file)),
  ];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    for (const address of source.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]+/gi) ?? [])
      expect(address.endsWith(".example")).toBe(true);
    for (const url of source.match(/https?:\/\/[a-z0-9.-]+(?=[:/'"`\s])/gi) ?? []) {
      const hostname = new URL(url).hostname;
      expect(
        hostname.endsWith(".example") || hostname === "127.0.0.1" || url === "http://www.w3.org",
      ).toBe(true);
    }
    expect(source).not.toMatch(
      /\/Users\/|\/Volumes\/|\/var\/folders\/|sk_live_[a-z0-9]|ghp_[a-z0-9]|BEGIN [A-Z ]*PRIVATE KEY/i,
    );
  }
});

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "evaluation identities, companies, contacts and vendors are explicitly synthetic",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      for (const person of Object.values(world.users)) {
        expect(person.name).toContain("Example");
        expect(person.email.endsWith(".example")).toBe(true);
      }
      for (const company of await world.owner.companies.listCompanies())
        expect(company.name).toContain("Example");
      for (const { contact } of await world.owner.contacts.listContacts()) {
        expect(contact.displayName).toContain("Example");
        const detail = await world.owner.contacts.getContact(contact.entityId);
        for (const identifier of detail.identifiers) {
          if (identifier.type === "email") expect(identifier.value.endsWith(".example")).toBe(true);
          if (identifier.type === "phone")
            expect(identifier.value.replace(/\D/g, "")).toMatch(/55501\d\d$/);
        }
      }
      await enable(world, "tables");
      const vendors = await seedVendors(world);
      expect(Object.keys(vendors.rows)).toHaveLength(5);
      for (const name of Object.keys(vendors.rows)) expect(name.startsWith("Example ")).toBe(true);
    } finally {
      await database.close();
    }
  },
  30_000,
);
