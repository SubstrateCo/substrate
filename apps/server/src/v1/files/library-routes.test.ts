import { failure } from "@substrate/contracts/result";

import { createTestScopes, createTestServices } from "../../test-support";
import { createLibraryRoutes } from "./library-routes";
import { expect, mock, test } from "bun:test";

const input = {
  organizationId: "org",
  requestId: "11111111-1111-4111-8111-111111111111",
  recordId: "22222222-2222-4222-8222-222222222222",
};

test("file updates without a name or parent are rejected before calling the service", async () => {
  const service = createTestServices().library;
  const update = mock(async () => failure("CONFLICT", "Service was called."));
  service.update = update;
  const response = await createLibraryRoutes(service, createTestScopes()).request("/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(update).not.toHaveBeenCalled();
});

test.each([{ name: "Renamed" }, { parentFolderId: null }])(
  "file updates forward the validated change %j",
  async (change) => {
    const service = createTestServices().library;
    const update = mock(async () => failure("NOT_FOUND", "Missing file."));
    service.update = update;
    const response = await createLibraryRoutes(service, createTestScopes()).request("/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, ...change }),
    });
    expect(response.status).toBe(404);
    expect(update).toHaveBeenCalledWith(expect.anything(), {
      requestId: input.requestId,
      recordId: input.recordId,
      confirmAccessChange: false,
      ...change,
    });
  },
);
