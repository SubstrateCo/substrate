import { scopeFixture } from "../../test-support";
import { createInterfacesService } from "./service";
import { expect, test } from "bun:test";

test("opening an interface reads its detail only; the people load for the share sheet", async () => {
  const reads: string[] = [];
  const scope = scopeFixture();
  // SAFETY: get and people call only these two repository methods.
  scope.repositories = {
    interfaces: {
      get: async (id: string) => {
        reads.push(`get:${id}`);
        return { entityId: id };
      },
      people: async (id: string) => {
        reads.push(`people:${id}`);
        return [];
      },
    },
  } as never;
  // SAFETY: get and people use none of the service dependencies.
  const service = createInterfacesService({} as never);
  const input = { organizationId: "org", interfaceId: crypto.randomUUID() };
  const opened = await service.get(scope, input);
  expect(opened).toMatchObject({
    success: true,
    data: { interface: { entityId: input.interfaceId } },
  });
  // Before: every open (and every interface hint) also read one row per workspace person.
  expect(reads).toEqual([`get:${input.interfaceId}`]);
  const people = await service.people(scope, input);
  expect(people.success && people.data).toEqual([]);
  expect(reads).toEqual([`get:${input.interfaceId}`, `people:${input.interfaceId}`]);
});
