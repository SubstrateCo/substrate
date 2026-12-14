import { dealFormSchema, dealTransitionFormSchema, toDealFields } from "./forms.ts";
import { crmWrite } from "./input.ts";
import { expect, test } from "bun:test";

const stageId = "00000000-0000-4000-8000-000000000001";
const companyId = "00000000-0000-4000-8000-000000000002";
const deal = {
  title: " Rollout ",
  companyId: "",
  contactId: "",
  stageId,
  amount: "",
  currency: "USD",
  closeDate: "",
  summary: "",
};

function issues(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return result.error?.issues.map((issue) => [issue.path.join("."), issue.message]) ?? [];
}

test("a new deal needs a customer, and an amount needs a currency", () => {
  expect(
    issues(dealFormSchema({ creating: true }).safeParse({ ...deal, amount: "10", currency: "" })),
  ).toEqual([
    ["companyId", "Choose a company or contact for this deal."],
    ["currency", "Choose a currency for this amount."],
  ]);
  expect(dealFormSchema({ creating: false }).safeParse(deal).success).toBe(true);
});

test("deal form values map to a valid API write", () => {
  const fields = toDealFields({ ...deal, companyId });
  expect(fields).toMatchObject({ title: "Rollout", amount: null, currency: null });
  expect(
    crmWrite.safeParse({
      action: "createDeal",
      organizationId: "workspace",
      contactEntityIds: [],
      ...fields,
    }).success,
  ).toBe(true);
});

test("an invalid stage does not hide customer and currency errors on a new deal", () => {
  const result = dealFormSchema({ creating: true }).safeParse({
    ...deal,
    stageId: 7,
    amount: "10",
    currency: "",
  });
  expect(issues(result)).toEqual(
    expect.arrayContaining([
      ["companyId", "Choose a company or contact for this deal."],
      ["currency", "Choose a currency for this amount."],
    ]),
  );
});

test("an invalid transition stage does not hide the required lost reason", () => {
  const result = dealTransitionFormSchema.safeParse({
    stageId: 7,
    outcome: "lost",
    lostReason: "",
  });
  expect(issues(result)).toContainEqual(["lostReason", "Enter a lost reason."]);
});

test("only a lost deal needs a lost reason", () => {
  const transition = { stageId, outcome: "lost" as const, lostReason: " " };
  expect(issues(dealTransitionFormSchema.safeParse(transition))).toEqual([
    ["lostReason", "Enter a lost reason."],
  ]);
  expect(dealTransitionFormSchema.safeParse({ ...transition, outcome: "won" }).success).toBe(true);
});
