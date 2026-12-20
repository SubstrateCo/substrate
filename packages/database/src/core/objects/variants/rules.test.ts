import {
  variantCatalog,
  type VariantCatalog,
  type VariantSelection,
} from "@substrate/contracts/objects/variants";

import { ConflictError, ValidationError } from "../../../errors";
import type { ObjectDefinition, ObjectRecord } from "../api";
import { fieldCodec } from "../scalars";
import { availableStateIds, planVariant, validateVariantCatalog } from "./rules";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { z } from "zod";

const variantId = crypto.randomUUID();
const otherId = crypto.randomUUID();
const lifecycleId = crypto.randomUUID();
const initialId = crypto.randomUUID();
const doneId = crypto.randomUUID();
const codec = fieldCodec((value) => z.union([z.string(), z.number(), z.boolean()]).parse(value));
const field = {
  owner: "test",
  label: "Value",
  type: "scalar",
  cardinality: "one",
  operations: ["read", "write"],
  codec,
  binding: {
    key: "test.value",
    partition: "test",
    select: sql`value`,
    read: (values: Readonly<ObjectRecord>) => values.value,
  },
} as const;
const definition: ObjectDefinition = {
  organizationId: "org",
  identity: { kind: "builtin", key: "test" },
  revision: 1,
  fields: { score: field, approved: field, historical: field, shared: field },
};
function catalog(): VariantCatalog {
  return {
    defaultVariantId: variantId,
    variants: [
      {
        id: variantId,
        name: "Standard",
        fields: [{ fieldId: "score", required: true, defaultValue: 0 }],
        lifecycleId,
      },
      { id: otherId, name: "Other", fields: [{ fieldId: "historical" }] },
    ],
    lifecycles: [
      {
        id: lifecycleId,
        name: "Flow",
        initialStateId: initialId,
        states: [
          { id: initialId, name: "Open", category: "open" },
          { id: doneId, name: "Done", category: "done", requiredFieldIds: ["approved"] },
        ],
        transitions: [{ from: initialId, to: doneId, requiredFieldIds: ["shared"] }],
      },
    ],
  };
}
const current: VariantSelection = { variantId, stateId: initialId, revision: 2, version: 3 };
function plan(overrides: Partial<Parameters<typeof planVariant>[0]> = {}) {
  return planVariant({
    catalog: catalog(),
    revision: 2,
    current,
    values: { score: 0 },
    changedFieldIds: [],
    creating: false,
    ...overrides,
  });
}
function write(changes: { variantId?: string; stateId?: string } = {}) {
  return { expectedRevision: 2, expectedVersion: 3, ...changes };
}

test("creation applies a default variant, scalar defaults and the initial category", () => {
  expect(plan({ current: undefined, creating: true, values: {} })).toEqual({
    selection: { variantId, stateId: initialId, revision: 2, version: 1 },
    defaults: { score: 0 },
    category: "open",
  });
  expect(plan({ current: undefined, values: {} })).toEqual({ defaults: {} });
  expect(
    plan({ catalog: { variants: [], lifecycles: [] }, current: undefined, creating: true }),
  ).toEqual({ defaults: {} });
});

test("no-op preserves the selection and real field edits advance its version", () => {
  expect(plan({ write: write() }).selection).toBe(current);
  expect(plan({ changedFieldIds: ["shared"] }).selection?.version).toBe(4);
  expect(plan({ values: { score: false } }).defaults).toEqual({});
  expect(() => plan({ values: { score: "" } })).toThrow("required");
  expect(() => plan({ values: { score: null } })).toThrow("required");
});

test("required fields reject whitespace-only text in variants, states and transitions", () => {
  expect(() => plan({ values: { score: " \t\n" } })).toThrow("score is required");
  expect(() =>
    plan({
      write: write({ stateId: doneId }),
      values: { score: 0, approved: " \t\n", shared: 0 },
    }),
  ).toThrow("approved is required");
  expect(() =>
    plan({
      write: write({ stateId: doneId }),
      values: { score: 0, approved: false, shared: " \t\n" },
    }),
  ).toThrow("shared is required");
  expect(plan({ values: { score: " valid " } }).selection).toBe(current);
});

test("creation defaults fill missing values without replacing false, zero or explicit clears", () => {
  for (const score of [false, 0]) {
    expect(plan({ creating: true, current: undefined, values: { score } }).defaults).toEqual({});
  }
  expect(
    plan({ creating: true, current: undefined, values: { score: undefined } }).defaults,
  ).toEqual({ score: 0 });
  expect(() => plan({ creating: true, current: undefined, values: { score: null } })).toThrow(
    "required",
  );
});

test("transitions enforce final state and edge requirements, accepting false and zero", () => {
  expect(() =>
    plan({ write: write({ stateId: doneId }), values: { score: 0, approved: false } }),
  ).toThrow("shared");
  const result = plan({
    write: write({ stateId: doneId }),
    values: { score: 0, approved: false, shared: 0 },
  });
  expect(result.selection).toEqual({ ...current, stateId: doneId, version: 4 });
  expect(result.category).toBe("done");
  expect(() => plan({ write: write({ stateId: crypto.randomUUID() }) })).toThrow(
    "Unknown lifecycle state",
  );
});

test("omitted transitions allow all states, empty transitions permit only no-op", () => {
  const data = catalog();
  data.lifecycles[0]!.transitions = [];
  expect(availableStateIds(data, current)).toEqual([initialId]);
  expect(() => plan({ catalog: data, write: write({ stateId: doneId }) })).toThrow("not allowed");
  delete data.lifecycles[0]!.transitions;
  expect(availableStateIds(data, current)).toEqual([initialId, doneId]);
  expect(
    plan({
      catalog: data,
      write: write({ stateId: doneId }),
      values: { score: 0, approved: false },
    }).selection?.stateId,
  ).toBe(doneId);
  expect(availableStateIds(data)).toEqual([]);
});

test("retired states preserve assignments but cannot be entered, even without transition restrictions", () => {
  const data = catalog();
  data.lifecycles[0]!.states[1]!.retired = true;
  delete data.lifecycles[0]!.transitions;
  expect(availableStateIds(data, current)).toEqual([initialId]);
  expect(() =>
    plan({
      catalog: data,
      write: write({ stateId: doneId }),
      values: { score: 0, approved: false },
    }),
  ).toThrow("retired lifecycle state");
  const assigned = { ...current, stateId: doneId };
  expect(
    plan({
      catalog: data,
      current: assigned,
      write: write({ stateId: doneId }),
      values: { score: 0, approved: false },
    }).selection,
  ).toBe(assigned);
  expect(availableStateIds(data, assigned)).toEqual([initialId, doneId]);
  expect(
    plan({
      catalog: data,
      current: assigned,
      write: write({ stateId: initialId }),
    }).selection?.stateId,
  ).toBe(initialId);
});

test("a retired initial state is invalid and cannot be used for creation or retyping", () => {
  const data = catalog();
  data.lifecycles[0]!.states[0]!.retired = true;
  expect(() => validateVariantCatalog(data, definition, ["open", "done"])).toThrow(
    "initial state cannot be retired",
  );
  expect(() => plan({ catalog: data, current: undefined, creating: true })).toThrow(
    "retired lifecycle state",
  );
  expect(() =>
    plan({
      catalog: data,
      current: { variantId: otherId, revision: 2, version: 3 },
      write: write({ variantId }),
    }),
  ).toThrow("retired lifecycle state");
});

test("terminal states allow entry and no-op but never exit, including unrestricted lifecycles", () => {
  const data = catalog();
  data.lifecycles[0]!.states[1]!.terminal = true;
  expect(() => validateVariantCatalog(data, definition, ["open", "done"])).not.toThrow();
  expect(
    plan({
      catalog: data,
      write: write({ stateId: doneId }),
      values: { score: 0, approved: false, shared: 0 },
    }).selection?.stateId,
  ).toBe(doneId);
  delete data.lifecycles[0]!.transitions;
  const assigned = { ...current, stateId: doneId };
  expect(availableStateIds(data, assigned)).toEqual([doneId]);
  expect(
    plan({
      catalog: data,
      current: assigned,
      write: write(),
      values: { score: 0, approved: false },
    }).selection,
  ).toBe(assigned);
  expect(() =>
    plan({
      catalog: data,
      current: assigned,
      write: write({ stateId: initialId }),
    }),
  ).toThrow("terminal lifecycle state");
  data.lifecycles[0]!.states[1]!.retired = true;
  expect(availableStateIds(data, assigned)).toEqual([doneId]);
  expect(
    plan({
      catalog: data,
      current: assigned,
      values: { score: 0, approved: false },
    }).selection,
  ).toBe(assigned);
});

test("catalogs reject every explicit edge from a terminal state, including self edges", () => {
  const data = catalog();
  data.lifecycles[0]!.states[1]!.terminal = true;
  for (const to of [initialId, doneId]) {
    data.lifecycles[0]!.transitions = [{ from: doneId, to }];
    expect(() => validateVariantCatalog(data, definition, ["open", "done"])).toThrow(
      "Terminal states cannot have outgoing transitions",
    );
  }
});

test("presentation metadata survives catalog parsing and state availability follows array order", () => {
  const data = catalog();
  data.variants[0]!.icon = "check";
  data.variants[0]!.color = "blue";
  data.lifecycles[0]!.states[1]!.color = "green";
  data.lifecycles[0]!.states.reverse();
  expect(variantCatalog.parse(data)).toEqual(data);
  expect(availableStateIds(data, current)).toEqual([doneId, initialId]);
});

test("creation and retyping cannot jump past the initial state or apply update defaults", () => {
  expect(() =>
    plan({
      creating: true,
      current: undefined,
      write: { ...write({ stateId: doneId }), expectedVersion: 0 },
    }),
  ).toThrow("initial state");
  expect(() =>
    plan({
      current: { variantId: otherId, revision: 2, version: 3 },
      write: write({ variantId, stateId: doneId }),
    }),
  ).toThrow("initial state");
  expect(() =>
    plan({
      current: { variantId: otherId, revision: 2, version: 3 },
      write: write({ variantId }),
      values: {},
    }),
  ).toThrow("required");
});

test("lifecycle-backed selections cannot bypass transitions by retyping", () => {
  const data = catalog();
  data.lifecycles[0]!.transitions = [];
  for (const stateId of [initialId, doneId]) {
    const selection = { ...current, stateId };
    expect(() =>
      plan({
        catalog: data,
        current: selection,
        write: write({ variantId: otherId }),
      }),
    ).toThrow("safe conversion policy");
    data.variants[1]!.lifecycleId = lifecycleId;
    expect(() =>
      plan({
        catalog: data,
        current: selection,
        write: write({ variantId: otherId, stateId: initialId }),
      }),
    ).toThrow("safe conversion policy");
    delete data.variants[1]!.lifecycleId;
  }
  expect(plan({ catalog: data, write: write({ variantId }) }).selection).toBe(current);
});

test("retyping from a variant without a lifecycle still starts the destination lifecycle", () => {
  expect(
    plan({
      current: { variantId: otherId, revision: 2, version: 3 },
      write: write({ variantId }),
    }).selection,
  ).toEqual({ ...current, version: 4 });
});

test("historical values survive but inapplicable field writes cannot pass", () => {
  const values = { score: 0, historical: "preserved", shared: "shared" };
  expect(() => plan({ values, changedFieldIds: ["shared"] })).not.toThrow();
  expect(values.historical).toBe("preserved");
  expect(() => plan({ values, changedFieldIds: ["historical"] })).toThrow("does not apply");
  expect(() => plan({ current: undefined, values, changedFieldIds: ["score"] })).toThrow(
    "does not apply",
  );
});

test("retired variants remain usable by existing records but cannot be selected", () => {
  const data = catalog();
  data.variants[0]!.retired = true;
  expect(plan({ catalog: data }).selection).toBe(current);
  expect(() => plan({ catalog: data, current: undefined, creating: true })).toThrow("retired");
  expect(() =>
    plan({
      catalog: data,
      current: { ...current, variantId: otherId },
      write: write({ variantId }),
    }),
  ).toThrow("retired");
});

test("both revision and version guard even no-op writes", () => {
  expect(() => plan({ write: { ...write(), expectedRevision: 1 } })).toThrow(ConflictError);
  expect(() => plan({ write: { ...write(), expectedVersion: 2 } })).toThrow(ConflictError);
});

test("catalog validation checks IDs, references, categories, duplicate fields and defaults", () => {
  expect(() => validateVariantCatalog(catalog(), definition, ["open", "done"])).not.toThrow();
  const invalid: Array<(data: VariantCatalog) => void> = [
    (data) => {
      data.variants[0]!.id = "invalid";
    },
    (data) => {
      data.defaultVariantId = crypto.randomUUID();
    },
    (data) => {
      data.variants[0]!.retired = true;
    },
    (data) => {
      data.variants.push(data.variants[0]!);
    },
    (data) => {
      data.variants[0]!.fields.push({ fieldId: "score" });
    },
    (data) => {
      data.variants[0]!.fields[0]!.fieldId = "missing";
    },
    (data) => {
      data.variants[0]!.lifecycleId = crypto.randomUUID();
    },
    (data) => {
      data.lifecycles[0]!.initialStateId = crypto.randomUUID();
    },
    (data) => {
      data.lifecycles[0]!.states[0]!.category = "unknown";
    },
    (data) => {
      data.lifecycles[0]!.states[0]!.requiredFieldIds = ["missing"];
    },
    (data) => {
      data.lifecycles[0]!.transitions![0]!.to = crypto.randomUUID();
    },
    (data) => {
      data.lifecycles[0]!.states[0]!.requiredFieldIds = ["historical"];
    },
  ];
  for (const mutate of invalid) {
    const data = catalog();
    mutate(data);
    expect(() => validateVariantCatalog(data, definition, ["open", "done"])).toThrow(
      ValidationError,
    );
  }
  const numeric = {
    ...definition,
    fields: {
      ...definition.fields,
      score: { ...field, codec: fieldCodec((value) => z.number().parse(value)) },
    },
  };
  const data = catalog();
  data.variants[0]!.fields[0]!.defaultValue = "not a number";
  expect(() => validateVariantCatalog(data, numeric, ["open", "done"])).toThrow("Invalid default");
});

test("metadata defaults cannot assign identities or multi-value fields even if codecs accept scalars", () => {
  const reference = {
    target: { type: "entities", types: ["company"] },
    inverse: "referenced_by",
  } as const;
  const forbidden = [
    { ...field, reference },
    { ...field, type: "record" },
    { ...field, type: "reference" },
    { ...field, type: "actor" },
    { ...field, cardinality: "many" as const },
    { ...field, type: "multi_select" },
  ];
  const data = catalog();
  data.variants[0]!.fields[0]!.defaultValue = crypto.randomUUID();
  for (const score of forbidden) {
    const identityDefinition = { ...definition, fields: { ...definition.fields, score } };
    expect(() => validateVariantCatalog(data, identityDefinition, ["open", "done"])).toThrow(
      "cannot have a default",
    );
    const withoutDefault = catalog();
    delete withoutDefault.variants[0]!.fields[0]!.defaultValue;
    expect(() =>
      validateVariantCatalog(withoutDefault, identityDefinition, ["open", "done"]),
    ).not.toThrow();
  }
});
