import { createInstallPreparation, DraftCheckTimeout } from "./install-preparation.ts";
import { expect, test } from "bun:test";
import { setImmediate } from "node:timers/promises";

test("renderer refusal and loss reject preparation", async () => {
  let id = "";
  const preparation = createInstallPreparation({
    send: (request) => {
      id = request.id;
    },
  });
  const refused = preparation.prepare();
  preparation.prepared({ id, ready: false });
  const refusalError = await refused.catch((error: Error) => error.message);
  expect(refusalError).toBe("Renderer could not prepare drafts for the update.");
  const lost = preparation.prepare();
  preparation.cancel();
  const lossError = await lost.catch((error: Error) => error.message);
  expect(lossError).toBe("Renderer could not prepare drafts for the update.");
});

test("an unanswered preparation request fails closed", async () => {
  const preparation = createInstallPreparation({ send: () => {}, timeoutMs: 1 });
  const error = await preparation.prepare().catch((error: Error) => error);
  expect(error).toBeInstanceOf(DraftCheckTimeout);
  expect(error).toHaveProperty("message", "Renderer could not prepare drafts for the update.");
});

test.each([true, false])(
  "a previous request's ready=%s reply cannot settle a new preparation",
  async (ready) => {
    const ids: string[] = [];
    const preparation = createInstallPreparation({
      send: ({ id }) => ids.push(id),
    });
    const first = preparation.prepare();
    preparation.prepared({ id: ids[0]!, ready: true });
    await first;

    let settled = false;
    const second = preparation.prepare().finally(() => {
      settled = true;
    });
    preparation.prepared({ id: ids[0]!, ready });
    await setImmediate();
    expect(settled).toBe(false);
    preparation.prepared({ id: ids[1]!, ready: true });
    await second;
    expect(settled).toBe(true);
  },
);

test("a concurrent preparation cannot replace the request awaiting approval", async () => {
  const ids: string[] = [];
  const preparation = createInstallPreparation({
    send: ({ id }) => ids.push(id),
  });
  const pending = preparation.prepare();
  const error = await preparation.prepare().catch((error: Error) => error.message);
  expect(error).toBe("Update preparation is already pending.");
  expect(ids).toHaveLength(1);
  preparation.prepared({ id: ids[0]!, ready: true });
  await pending;
});
