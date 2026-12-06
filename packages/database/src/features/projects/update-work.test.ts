import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

const f = setupDatabase();

beforeEach(async () => {
  await f.verifyEmails();
});

test("saving a project unchanged writes nothing and tells nobody; a change still does", async () => {
  const projects = (await f.forSession("alice")).projects;
  const project = (await projects.create({ name: "Launch", description: "Ship it" })).result;
  const same = await measureDatabaseWork(() =>
    projects.update(project.entityId, { name: "Launch", description: "Ship it" }),
  );
  // Before: 9 statements and 2 hints for the same name and description.
  expect(same.result.hints).toEqual([]);
  expect(same.result.result).toMatchObject({ name: "Launch", description: "Ship it" });
  expect(same.statements).toBeLessThan(9);
  const renamed = await projects.update(project.entityId, {
    name: "Launch v2",
    description: "Ship it",
  });
  expect(renamed.hints.length).toBeGreaterThan(0);
  expect(renamed.result).toMatchObject({ name: "Launch v2" });
  const described = await projects.update(project.entityId, {
    name: "Launch v2",
    description: "Ship it soon",
  });
  expect(described.hints.length).toBeGreaterThan(0);
  expect(described.result).toMatchObject({ description: "Ship it soon" });
});
