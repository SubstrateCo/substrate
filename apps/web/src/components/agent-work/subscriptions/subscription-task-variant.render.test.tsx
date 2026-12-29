import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import "@/components/test-support";
import { SubscriptionTaskVariant } from "./subscription-task-variant";
import type { SubscriptionDraft } from "@/lib/agent-work/subscriptions/draft";
import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";

const configuration = {
  ...standardTaskConfiguration("00000000-0000-4000-8000-000000000010"),
  revision: 9,
  catalogRevision: 3,
};

test("a saved workflow filter reads back its type, states and selection-only setting", () => {
  const variant = configuration.catalog.variants[0]!;
  const states = configuration.catalog.lifecycles[0]!.states;
  const value = {
    variantId: variant.id,
    expectedRevision: 3,
    fromStateId: states[0]!.id,
    toStateId: states[1]!.id,
    changedTo: true as const,
  };
  let changed: SubscriptionDraft["taskVariant"];
  const view = render(
    <SubscriptionTaskVariant
      configuration={configuration}
      unavailable={false}
      value={value}
      disabled={false}
      onChange={(value) => {
        changed = value;
      }}
    />,
  );
  expect(view.getByLabelText("Task type (optional)").textContent).toContain(variant.name);
  expect(view.getByLabelText("From workflow state (optional)").textContent).toContain(
    states[0]!.name,
  );
  expect(view.getByLabelText("To workflow state (optional)").textContent).toContain(
    states[1]!.name,
  );
  const checkbox = view.getByLabelText("Only when changing to this task type");
  expect(checkbox.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(checkbox);
  expect(changed!).toEqual({
    variantId: variant.id,
    expectedRevision: 3,
    fromStateId: states[0]!.id,
    toStateId: states[1]!.id,
  });
  view.unmount();
});

test("an unavailable workflow stays locked even with a cached published configuration", () => {
  const view = render(
    <SubscriptionTaskVariant
      configuration={configuration}
      unavailable
      value={{ variantId: configuration.catalog.variants[0]!.id, expectedRevision: 2 }}
      disabled={false}
      onChange={() => {
        throw new Error("Must retain the saved revision");
      }}
    />,
  );
  expect(view.getByText("Project task configuration is unavailable.")).toBeTruthy();
  expect(view.getByLabelText("Task type (optional)").hasAttribute("disabled")).toBe(true);
  const review = view.getByRole("button", { name: "Use current workflow with these states" });
  expect(review.hasAttribute("disabled")).toBe(true);
  view.unmount();
});

test("stale state selections stay visible and cannot be edited into a broader filter", () => {
  const view = render(
    <SubscriptionTaskVariant
      configuration={configuration}
      unavailable={false}
      value={{
        variantId: configuration.catalog.variants[0]!.id,
        expectedRevision: 2,
        toStateId: "missing-state",
      }}
      disabled={false}
      onChange={() => {
        throw new Error("Must retain stale selection");
      }}
    />,
  );
  expect(
    view.getByText("The task workflow changed. Select the task type again before saving."),
  ).toBeTruthy();
  expect(view.getByLabelText("To workflow state (optional)").textContent).toContain(
    "Unavailable workflow state",
  );
  expect(view.getByLabelText("To workflow state (optional)").hasAttribute("disabled")).toBe(true);
  view.unmount();
});

test("reviewing a changed catalog keeps both workflow states and uses its published revision", () => {
  const states = configuration.catalog.lifecycles[0]!.states;
  const selection = {
    variantId: configuration.catalog.variants[0]!.id,
    expectedRevision: 2,
    fromStateId: states[0]!.id,
    toStateId: states[1]!.id,
    changedTo: true as const,
  };
  let changed: SubscriptionDraft["taskVariant"];
  const view = render(
    <SubscriptionTaskVariant
      configuration={configuration}
      unavailable={false}
      value={selection}
      disabled={false}
      onChange={(value) => {
        changed = value;
      }}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Use current workflow with these states" }));
  expect(changed!).toEqual({ ...selection, expectedRevision: configuration.catalogRevision });
  view.unmount();
});
