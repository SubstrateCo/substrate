import { createCallBudget } from "./budget";
import { expect, test } from "bun:test";

test("a viewer's interface can burst to capacity, then waits for tokens to refill", () => {
  let time = 0;
  const budget = createCallBudget({ capacity: 3, refillPerSecond: 1, now: () => time });
  for (let call = 0; call < 3; call++) expect(budget.take("viewer").allowed).toBe(true);
  expect(budget.take("viewer")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  expect(budget.take("other viewer").allowed).toBe(true);
  time = 1000;
  expect(budget.take("viewer").allowed).toBe(true);
  expect(budget.take("viewer").allowed).toBe(false);
});
