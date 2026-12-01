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
    "@[task:------------------------------------]",
  ])
    expect(() => messageReferences(body)).toThrow("Invalid reference");
});

test("channel and thread references retain distinct structured identities", () => {
  expect(
    messageReferences(`See #general @[channel:${id}] @[thread:${id}] @[channel:${id}]`),
  ).toEqual([
    { kind: "channel", id },
    { kind: "thread", id },
  ]);
  expect(() => messageReferences(`@[message:${id}]`)).toThrow("Invalid reference");
});

test("a rejected reference names its token and the kinds a message can mention", () => {
  expect(() => messageReferences(`Updated @[unsupported:${id}] today`)).toThrow(
    `Invalid reference @[unsupported:${id}]. Write a mention as @[kind:id] with the record's ID, where kind is one of: person, agent, channel, thread, task,`,
  );
});

test("every record type that messages link to can be mentioned", () => {
  expect(
    messageReferences(
      `@[deal:${id}] @[calendar_event:${id}] @[table_row:${id}] @[interface:${id}] @[file:${id}] @[file_folder:${id}]`,
    ),
  ).toEqual([
    { kind: "deal", id },
    { kind: "calendar_event", id },
    { kind: "table_row", id },
    { kind: "interface", id },
    { kind: "file", id },
    { kind: "file_folder", id },
  ]);
});
