import {
  interactionFormSchema,
  localDateTime,
  toInteractionInput,
  type InteractionFormValues,
} from "./interaction-forms.ts";
import { expect, test } from "bun:test";

const contact = { contactEntityId: crypto.randomUUID(), name: "Ada" };
const values: InteractionFormValues = {
  participants: [contact],
  kind: "call",
  occurredAt: "2026-11-10T10:30",
  endedAt: "",
  summary: "  Renewal call  ",
  messageId: "",
  consent: false,
};

test("a request carries local field times as UTC instants", () => {
  const input = toInteractionInput({ ...values, endedAt: "2026-11-10T11:00" });
  expect(input.occurredAt).toBe(new Date(2026, 10, 10, 10, 30).toISOString());
  expect(input.endedAt).toBe(new Date(2026, 10, 10, 11, 0).toISOString());
  expect(input.participants).toEqual([contact.contactEntityId]);
  expect(input.summary).toBe("Renewal call");
});

test("an empty end time is sent as no end", () => {
  expect(toInteractionInput(values).endedAt).toBeNull();
});

test("a stored instant fills the local field it came from", () => {
  const instant = new Date(2026, 10, 10, 10, 30).toISOString();
  expect(localDateTime(instant)).toBe("2026-11-10T10:30");
  expect(localDateTime(null)).toBe("");
});

test("an interaction cannot end before it starts", () => {
  const schema = interactionFormSchema();
  expect(schema.safeParse({ ...values, endedAt: "2026-11-10T10:00" }).success).toBe(false);
  expect(schema.safeParse({ ...values, endedAt: "2026-11-10T10:30" }).success).toBe(true);
});

test("a summary-only edit ignores the times it does not show", () => {
  const schema = interactionFormSchema({ participants: false, times: false });
  expect(schema.safeParse({ ...values, participants: [], occurredAt: "" }).success).toBe(true);
  expect(schema.safeParse({ ...values, summary: "   " }).success).toBe(false);
});

test("a publication needs a source message and consent", () => {
  const schema = interactionFormSchema({ publication: true });
  const messageId = crypto.randomUUID();
  expect(schema.safeParse({ ...values, messageId, consent: false }).success).toBe(false);
  expect(schema.safeParse({ ...values, messageId: "", consent: true }).success).toBe(false);
  expect(schema.safeParse({ ...values, messageId, consent: true }).success).toBe(true);
});
