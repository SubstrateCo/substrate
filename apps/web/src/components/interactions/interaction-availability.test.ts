import {
  hasInteractionEdits,
  interactionFields,
  interactionPreferences,
} from "./interaction-availability";
import { expect, test } from "bun:test";

test("retired interaction fields drop stale filters and latest sorting without losing native preferences", () => {
  const saved = {
    kind: "call",
    origin: "manual",
    days: "7",
    directorySort: "latest",
    count: 3,
  } as const;
  const fields = interactionFields((id) => id === "origin");
  expect(interactionPreferences(saved, fields)).toEqual({
    ...saved,
    kind: undefined,
    days: "all",
    directorySort: "name",
  });
  expect(
    interactionPreferences(
      saved,
      interactionFields(() => true),
    ),
  ).toEqual(saved);
});

test("retiring summary preserves manual participant edits without enabling edits of synced records", () => {
  const fields = interactionFields(() => false);
  const record = { kind: "call", occurredAt: "2025-04-01T10:30:40Z", participants: [{}] };
  expect(hasInteractionEdits(fields, { ...record, origin: "manual" })).toBe(true);
  expect(hasInteractionEdits(fields, { ...record, origin: "calendar_event" })).toBe(false);
  expect(hasInteractionEdits(fields, { ...record, origin: "message_publication" })).toBe(false);
});

test("native manual creation requires type, start and writable summary but not end time", () => {
  const manual = interactionFields(
    (id, operation) => id !== "endedAt" && (operation === "read" || id === "summary"),
  );
  expect(manual.create).toBe(true);
  expect(manual.duration).toBe(false);
  for (const missing of ["kind", "occurredAt", "summary"]) {
    expect(interactionFields((id) => id !== missing).create).toBe(false);
  }
  expect(interactionFields((_, operation) => operation === "read").create).toBe(false);
});
