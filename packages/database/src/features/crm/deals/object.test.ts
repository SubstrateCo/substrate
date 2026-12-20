import { dealFields } from "@substrate/contracts/crm/input";

import { normalizeObjectPatch, objectProjection } from "../../../core/objects";
import { dealObject, dealProjection, planDealScalars } from "./object";
import { expect, test } from "bun:test";

const stageId = "00000000-0000-4000-8000-000000000001";

test("deal scalar plans preserve exact decimal precision and separate header writes", () => {
  const before = dealFields.parse({
    title: "Sale",
    stageId,
    amount: "999999999999999.9998",
    currency: "USD",
    summary: "Original",
  });
  const plan = planDealScalars("org", before, {
    ...before,
    title: "  Renamed  ",
    amount: "999999999999999.9999",
  });
  expect(plan.normalized.amount).toBe("999999999999999.9999");
  expect(plan.partitions.get("header")).toEqual({ title: "Renamed" });
  expect(plan.partitions.get("deal")).toEqual({ amount: "999999999999999.9999" });
  expect(plan.changes.map(({ fieldId }) => fieldId)).toEqual(["title", "amount"]);
  expect(plan.after.summary).toBe("Original");
});

test("equivalent money representations and untouched fields produce no diff", () => {
  const value = dealFields.parse({ title: "Sale", stageId, amount: "001.23", currency: "USD" });
  const plan = planDealScalars("org", { ...value, amount: "1.2300" }, value);
  expect(plan.changes).toEqual([]);
  expect(plan.partitions.size).toBe(0);
});

test("deal scalar plans exclude native fields and apply explicit clears", () => {
  const before = {
    ...dealFields.parse({
      title: "Sale",
      stageId,
      amount: "12.34",
      currency: "USD",
      expectedCloseDate: "2026-12-31",
      summary: "Original",
    }),
    outcome: "open",
    version: 1,
  };
  const clears = { amount: null, currency: null, expectedCloseDate: null, summary: "" };
  const expected = { title: "Sale", ...clears };
  const plan = planDealScalars("org", before, {
    ...before,
    ...clears,
    stageId: "00000000-0000-4000-8000-000000000002",
    companyEntityId: stageId,
    contactEntityIds: [stageId],
  });
  expect(plan.normalized).toEqual(expected);
  expect(plan.after).toEqual(expected);
  expect(plan.partitions.get("deal")).toEqual(clears);
  expect(plan.changes.map(({ fieldId }) => fieldId)).toEqual(Object.keys(clears));
});

test("generic deal writes cannot change native relationship or lifecycle fields", () => {
  const definition = dealObject("org");
  for (const [id, value] of Object.entries({
    companyEntityId: stageId,
    stageId,
    outcome: "won",
    closedAt: new Date(),
    lostReason: "Lost",
    ownerActorEntityId: stageId,
    archivedAt: new Date(),
    version: 99,
  })) {
    expect(() => normalizeObjectPatch(definition, { [id]: value })).toThrow();
  }
  expect(() => normalizeObjectPatch(definition, { contactEntityIds: [stageId] })).toThrow();
});

test("deal list and board projections expose only their existing response keys", () => {
  expect(Object.keys(dealProjection("org", "list"))).toEqual([
    "entityId",
    "title",
    "stageId",
    "outcome",
    "amount",
    "currency",
    "expectedCloseDate",
  ]);
  expect(Object.keys(dealProjection("org", "board"))).toEqual([
    "entityId",
    "title",
    "stageId",
    "amount",
    "currency",
  ]);
  const definition = dealObject("org");
  expect(objectProjection(definition, ["amount"]).amount).toBe(
    definition.fields.amount.binding.select,
  );
});

test("deal relationship descriptions use native storage and keep generic writes protected", () => {
  const definition = dealObject("org");
  expect(definition.fields.companyEntityId.reference).toEqual({
    target: { type: "entities", types: ["company"] },
    inverse: "deal",
  });
  expect(definition.fields.companyEntityId.cardinality).toBe("one");
  expect(definition.fields.companyEntityId.binding.partition).toBe("relations");
  expect(definition.fields.companyEntityId.binding.read({ companyEntityId: stageId })).toBe(
    stageId,
  );
  expect(definition.fields.contactEntityIds.reference).toEqual({
    target: { type: "entities", types: ["contact"] },
    inverse: "deal",
  });
  expect(definition.fields.contactEntityIds.cardinality).toBe("many");
  expect(definition.fields.contactEntityIds.binding.partition).toBe("relations");
  expect(definition.fields.contactEntityIds.binding.read({ contactEntityIds: [stageId] })).toEqual([
    stageId,
  ]);
  expect(definition.fields.companyEntityId.protected).toBe(true);
  expect(definition.fields.contactEntityIds.protected).toBe(true);
  expect(Object.keys(dealProjection("org", "full"))).not.toContain("contactEntityIds");
});
