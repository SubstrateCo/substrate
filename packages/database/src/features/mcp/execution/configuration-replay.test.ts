import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { AccessDeniedError } from "../../../errors";
import { requireConfigurationReplay } from "./configuration-replay";
import { expect, test } from "bun:test";

test("configuration replay checks lookup fields and every saved target choice", () => {
  const saved = standardTaskConfiguration(crypto.randomUUID());
  const referenceFieldId = crypto.randomUUID();
  saved.fields = [
    { id: referenceFieldId, type: "relation", name: "Clients", target: "company", multiple: true },
    {
      id: crypto.randomUUID(),
      type: "lookup",
      name: "Name",
      referenceFieldId,
      targetFieldId: "name",
    },
  ];
  saved.lookupTargets = [
    {
      referenceFieldId,
      fields: [
        { id: "name", label: "Name" },
        { id: "summary", label: "Summary" },
      ],
    },
  ];
  expect(() =>
    requireConfigurationReplay(saved, { ...saved, revision: saved.revision + 1 }),
  ).not.toThrow();
  expect(() =>
    requireConfigurationReplay(saved, { ...saved, fields: saved.fields.slice(0, 1) }),
  ).toThrow(AccessDeniedError);
  expect(() =>
    requireConfigurationReplay(saved, {
      ...saved,
      lookupTargets: [{ referenceFieldId, fields: [{ id: "name", label: "Name" }] }],
    }),
  ).toThrow(AccessDeniedError);
});
