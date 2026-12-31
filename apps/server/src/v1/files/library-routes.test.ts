import {
  createTestEndpoints,
  createTestScopes,
  createTestServices,
  scopeFixture,
} from "../../test-support";
import { createLibraryRoutes } from "./library-routes";
import { expect, mock, test } from "bun:test";

const input = {
  organizationId: "org",
  requestId: "11111111-1111-4111-8111-111111111111",
  recordId: "22222222-2222-4222-8222-222222222222",
};

test("file updates reject empty changes and paths before writing to the library", async () => {
  const scope = scopeFixture();
  const update = mock(async () => {
    throw new Error("Repository was called.");
  });
  const scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        library: { ...scope.repositories.library, update },
      }),
    },
  });
  const routes = createLibraryRoutes(createTestServices().library, createTestEndpoints(scopes));
  for (const body of [input, { ...input, name: "../notes" }]) {
    const response = await routes.request("/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      success: false,
      error: { code: "INVALID_INPUT" },
    });
  }
  expect(update).not.toHaveBeenCalled();
});

test("file list forwards a workspace label filter and rejects duplicate IDs", async () => {
  const scope = scopeFixture();
  const list = mock(async () => ({ items: [], nextCursor: null }));
  const scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        library: { ...scope.repositories.library, list },
      }),
    },
  });
  const routes = createLibraryRoutes(createTestServices().library, createTestEndpoints(scopes));
  const path = `/?organizationId=org&labelIds=${input.recordId},`;
  expect((await routes.request(path + input.requestId)).status).toBe(200);
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ labelIds: [input.recordId, input.requestId] }),
  );
  expect((await routes.request(path + input.recordId)).status).toBe(400);
  expect(list).toHaveBeenCalledTimes(1);
});

test("attaching returns the committed service result", async () => {
  const services = createTestServices();
  const fileRecordId = crypto.randomUUID();
  const attachToRecord = mock(async () => ({
    result: { id: "attachment", changed: true },
    hints: [],
  }));
  services.library.attachToRecord = attachToRecord;
  const response = await createLibraryRoutes(services.library, createTestEndpoints()).request(
    "/attach",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, fileRecordId }),
    },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: { id: "attachment", changed: true },
  });
  expect(attachToRecord).toHaveBeenCalledWith(
    expect.objectContaining({ organizationId: input.organizationId }),
    input.recordId,
    fileRecordId,
  );
});
