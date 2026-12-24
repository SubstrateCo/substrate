import { createDatabase } from "../client";
import { organization } from "../core/organizations/schema";
import { setupDatabase } from "../testing/database/database";
import { createTestDatabases } from "../testing/database/databases";
import { testDatabaseURL } from "../testing/database/environment";
import { maintenanceOptions, runMaintenance } from "./workspace-schemas";
import { expect, test } from "bun:test";

const url = "postgres://operator@localhost:5433/example_test";
const flags = [
  "--apply",
  "--writers-stopped",
  "--backup-verified",
  "--confirm-target=localhost:5433/example_test",
];

test("apply requires every acknowledgement and the exact target", () => {
  expect(maintenanceOptions(url, [])).toEqual({
    target: "localhost:5433/example_test",
    database: "example_test",
    apply: false,
  });
  expect(maintenanceOptions(url, flags).apply).toBe(true);
  for (const flag of flags)
    expect(() =>
      maintenanceOptions(
        url,
        flags.filter((value) => value !== flag),
      ),
    ).toThrow("Apply requires");
  for (const other of [
    "remote:5433/example_test",
    "localhost:5432/example_test",
    "localhost:5433/other_test",
  ])
    expect(() => maintenanceOptions(`postgres://${other}`, flags)).toThrow("Apply requires");
  expect(() => maintenanceOptions(url, [...flags, "--force"])).toThrow("Apply requires");
});

const f = setupDatabase();

test("inventory counts legacy rows per organization without provisioning destinations", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Maintenance" });
  await repos.tasks.create({ projectEntityId: project.entityId, title: "Copy" });
  const connection = testDatabaseURL().href;
  const result = await runMaintenance(connection, []);
  expect(result.applied).toBe(false);
  expect(result.organizations).toMatchObject([
    { organizationId: f.orgA, legacy: { projects: 1, tasks: 1 }, ready: true },
    { organizationId: f.orgB, legacy: { projects: 0, tasks: 0 }, ready: true },
  ]);
  expect(await runMaintenance(connection, [])).toEqual(result);
});

test("cutover refuses replay even when copied tables are empty and another organization is new", async () => {
  const databases = await createTestDatabases(1);
  const connectionString = databases.connections[0]!;
  const { db, close } = createDatabase({ connectionString });
  try {
    await db.insert(organization).values({ id: "first", name: "First", slug: "first" });
    const { target } = await runMaintenance(connectionString, []);
    const apply = [
      "--apply",
      "--writers-stopped",
      "--backup-verified",
      `--confirm-target=${target}`,
    ];
    expect((await runMaintenance(connectionString, apply)).applied).toBe(true);
    await db.insert(organization).values({ id: "second", name: "Second", slug: "second" });
    expect(runMaintenance(connectionString, apply)).rejects.toThrow("Existing workspace tables");
    expect((await runMaintenance(connectionString, [])).organizations).toMatchObject([
      { organizationId: "first", ready: false, destination: { projects: true, tasks: true } },
      { organizationId: "second", ready: true },
    ]);
  } finally {
    await close();
    await databases.close();
  }
});
