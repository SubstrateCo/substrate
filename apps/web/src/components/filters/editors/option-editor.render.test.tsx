import "@/components/test-support";
import type { FilterClause, OptionFilterField } from "../types";
import { OptionEditor } from "./option-editor";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";
import { CalendarDays } from "lucide-react";

afterEach(cleanup);

test("unchecking the last calendar excludes it instead of clearing the filter", async () => {
  const field: OptionFilterField = {
    id: "calendar",
    label: "Calendar",
    icon: CalendarDays,
    kind: "option",
    multiple: true,
    options: [{ value: "work", label: "Work" }],
    emptyClause: { operator: "is not", values: ["work"] },
  };
  let changed: FilterClause | undefined;
  const view = render(
    <OptionEditor
      field={field}
      clause={{ operator: "is", values: ["work"] }}
      onChange={(clause) => {
        changed = clause;
      }}
      onDone={() => {}}
    />,
  );
  await act(async () => fireEvent.click(view.getByRole("option", { name: "Work" })));
  expect(changed).toEqual({ operator: "is not", values: ["work"] });
  view.rerender(
    <OptionEditor
      field={{ ...field, checks: "unchosen", emptyClause: undefined }}
      clause={changed}
      onChange={(clause) => {
        changed = clause;
      }}
      onDone={() => {}}
    />,
  );
  expect(view.getByRole("option", { name: "Work" }).getAttribute("aria-checked")).toBe("false");
  await act(async () => fireEvent.click(view.getByRole("option", { name: "Work" })));
  expect(changed).toBeUndefined();
});
