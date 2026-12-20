import { normalizeObjectPatch, prepareObjectPatch } from "../../../core/objects";
import { interactionObject } from "./objects";
import { expect, test } from "bun:test";

test("interaction diffs compare instants and distinguish omitted and cleared end times", () => {
  const definition = interactionObject("org", "manual");
  const before = {
    summary: "Met",
    kind: "meeting",
    occurredAt: new Date("2026-01-01T10:00:00Z"),
    endedAt: new Date("2026-01-01T11:00:00Z"),
  };
  expect(
    prepareObjectPatch(definition, before, {
      summary: " Met ",
      occurredAt: new Date(before.occurredAt),
      endedAt: undefined,
    }).changes,
  ).toEqual([]);
  expect(prepareObjectPatch(definition, before, { endedAt: null }).changes).toEqual([
    { fieldId: "endedAt", partition: "interaction", before: before.endedAt, after: null },
  ]);
});

test("imported event attributes and participant changes require native commands", () => {
  const definition = interactionObject("org", "meeting");
  expect(normalizeObjectPatch(definition, { summary: " Revised " })).toEqual({
    summary: "Revised",
  });
  for (const key of ["kind", "occurredAt", "endedAt", "participants", "origin", "sourceKey"])
    expect(() => normalizeObjectPatch(definition, { [key]: null })).toThrow();
  expect(() =>
    normalizeObjectPatch(interactionObject("org", "manual"), { kind: "not-a-kind" }),
  ).toThrow();
});
