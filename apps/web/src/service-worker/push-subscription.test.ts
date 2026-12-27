import { replacePushSubscription } from "./push-subscription";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const next = { endpoint: "new", toJSON: () => ({ endpoint: "new", keys: { auth: "renewed" } }) };

function harness() {
  const writes: RequestInit[] = [];
  const status = { PUT: 200, DELETE: 200 };
  const send = async (_path: string, init: RequestInit) => {
    writes.push({ method: init.method, body: init.body });
    return new Response(null, { status: init.method === "PUT" ? status.PUT : status.DELETE });
  };
  return { writes, status, replace: (old: string) => replacePushSubscription(send, old, next) };
}

const put = { method: "PUT", body: JSON.stringify(next.toJSON()) };
const remove = { method: "DELETE", body: JSON.stringify({ endpoint: "old" }) };

test("a failed push replacement retains the old endpoint until a retry succeeds", async () => {
  const { writes, status, replace } = harness();
  status.PUT = 500;
  await rejects(replace("old"), /PUT failed \(500\)/);
  expect(writes).toEqual([put]);

  status.PUT = 200;
  await replace("old");
  expect(writes).toEqual([put, put, remove]);
});

test("a push key rotation never deletes the endpoint it just saved", async () => {
  const { writes, replace } = harness();
  await replace(next.endpoint);
  expect(writes).toEqual([put]);
});

test("push cleanup failure reports the failed delete without repeating the save", async () => {
  const { writes, status, replace } = harness();
  status.DELETE = 503;
  await rejects(replace("old"), /DELETE failed \(503\)/);
  expect(writes).toEqual([put, remove]);
});
