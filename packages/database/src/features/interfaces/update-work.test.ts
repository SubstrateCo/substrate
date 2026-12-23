import { createInterface, updateInterface } from "@substrate/contracts/interfaces/definition";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { interfacesRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("an interface update hydrates sharing members only for its final response", async () => {
  await f.verifyEmails();
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "interfaces",
    enabled: true,
  });
  const scope = { organizationId: f.orgA, actorEntityId: f.alice };
  const repo = interfacesRepository(new RepositoryContext(f.db, scope));
  const first = await repo.create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Board",
      description: "Keep the description",
      definition: {
        spec: {
          root: "page",
          elements: {
            page: { type: "Stack", children: ["title"] },
            title: { type: "Heading", props: { text: "Keep the definition" } },
          },
        },
      },
    }),
  );
  await repo.share({
    requestId: crypto.randomUUID(),
    interfaceId: first.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    interfacesRepository(new RepositoryContext(recorded.db, scope)).update(
      updateInterface.parse({
        requestId: crypto.randomUUID(),
        interfaceId: first.entityId,
        expectedVersion: 1,
        name: "Renamed board",
      }),
    ),
  );
  expect(measured.result).toMatchObject({
    name: "Renamed board",
    description: "Keep the description",
    definition: first.definition,
    version: 2,
    level: "owner",
  });
  expect(measured.result.members).toEqual(
    expect.arrayContaining([
      { actorEntityId: f.alice, level: "owner", isLastActiveOwner: true },
      { actorEntityId: f.bob, level: "view", isLastActiveOwner: false },
    ]),
  );
  // Count executed sharing-list SELECTs, not the distinct permission checks inside the write.
  const memberReads = recorded.queries.filter(
    (query) =>
      query.startsWith('select "actor_entity_id", "level",') &&
      query.includes('from "entity_grants"'),
  ).length;
  console.log(
    JSON.stringify({ interfaceUpdate: { memberReads, statements: measured.statements } }),
  );
  expect(memberReads).toBe(1);
  expect(measured.statements).toBeLessThanOrEqual(12);
});
