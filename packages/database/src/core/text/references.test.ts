import { referenceEntityKinds } from "@substrate/contracts/messaging/references";

import { messageReferences } from "./references";
import { expect, test } from "bun:test";

const id = "12345678-1234-1234-1234-123456789abc";
test("structured references deduplicate by kind and identity, without interpreting plain names", () => {
  expect(
    messageReferences(`Hello @Alice **work** @[task:${id}] @[task:${id}] @[person:${id}]`),
  ).toEqual([
    { kind: "task", id },
    { kind: "person", id },
  ]);
});
test("malformed and unsupported references are rejected", () => {
  for (const body of [
    "@[task:no]",
    `@[unsupported:${id}]`,
    `@[interface:invalid]`,
    "@[task:------------------------------------]",
  ])
    expect(() => messageReferences(body)).toThrow("Invalid reference");
});

test("channel, thread and message references retain distinct structured identities", () => {
  expect(
    messageReferences(
      `See #general @[channel:${id}] @[thread:${id}] @[message:${id}] @[channel:${id}]`,
    ),
  ).toEqual([
    { kind: "channel", id },
    { kind: "thread", id },
    { kind: "message", id },
  ]);
});

test("every record type that messages link to can be mentioned", () => {
  const body = referenceEntityKinds.map((kind) => `@[${kind}:${id}]`).join(" ");
  expect(messageReferences(body)).toEqual(referenceEntityKinds.map((kind) => ({ kind, id })));
});
