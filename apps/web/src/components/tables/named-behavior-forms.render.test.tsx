import "@/components/test-support";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import type { NamedAction, NamedRule } from "./named-behavior";
import type { TableDetail } from "./types";
import { expect, mock, test } from "bun:test";

const { fireEvent, render, waitFor } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");
await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({
    title,
    children,
    onSubmit,
    error,
  }: {
    title: string;
    children: ReactNode;
    onSubmit: () => void;
    error?: Error | string | null;
  }) => (
    <form
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      {error && <p role="alert">{String(error)}</p>}
      <Button type="submit">Save</Button>
    </form>
  ),
}));
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ActionForm, RuleForm } = await import("./named-behavior-forms");

const column: TableColumn = {
  id: crypto.randomUUID(),
  name: "Amount",
  type: "number",
  format: "number",
  decimals: 2,
};
const detail: TableDetail = {
  actors: [],
  table: {
    entityId: crypto.randomUUID(),
    organizationId: "org",
    entityType: "table",
    name: "Tracker",
    description: "",
    aliases: [],
    terms: [],
    rules: [],
    actions: [],
    archived: false,
    level: "owner",
    schemaVersion: 5,
    rowCount: 0,
    columns: [column],
    primaryColumnId: null,
    members: [],
    views: [],
  },
};

test("renaming a rule keeps advanced conditions that the filter bar cannot edit", async () => {
  const initial: NamedRule = {
    id: crypto.randomUUID(),
    name: "Large amount",
    filters: [{ fieldId: column.id, operator: "gte", value: 100 }],
  };
  const saved: NamedRule[] = [];
  const close = mock(() => {});
  const ui = render(
    <TooltipProvider>
      <RuleForm
        detail={detail}
        initial={initial}
        pending={false}
        error={null}
        onClose={close}
        onSave={async (value) => {
          saved.push(value);
        }}
      />
    </TooltipProvider>,
  );
  try {
    fireEvent.change(ui.getByLabelText("Rule name"), { target: { value: "Very large" } });
    fireEvent.submit(ui.getByRole("form", { name: "Edit rule" }));
    await waitFor(() => expect(saved).toEqual([{ ...initial, name: "Very large" }]));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  } finally {
    ui.unmount();
  }
});

test("action editing sends typed values and retains the rule guard and stable ID", async () => {
  const rule: NamedRule = { id: crypto.randomUUID(), name: "Eligible", filters: [] };
  const initial: NamedAction = {
    id: crypto.randomUUID(),
    name: "Set amount",
    ruleId: rule.id,
    set: { [column.id]: 2 },
  };
  const saved: NamedAction[] = [];
  const ui = render(
    <TooltipProvider>
      <ActionForm
        detail={{ ...detail, table: { ...detail.table, rules: [rule] } }}
        initial={initial}
        pending={false}
        error={null}
        onClose={() => {}}
        onSave={async (value) => {
          saved.push(value);
        }}
      />
    </TooltipProvider>,
  );
  try {
    fireEvent.change(ui.getByLabelText("Amount"), { target: { value: "12.5" } });
    fireEvent.submit(ui.getByRole("form", { name: "Edit action" }));
    await waitFor(() => expect(saved).toEqual([{ ...initial, set: { [column.id]: 12.5 } }]));
  } finally {
    ui.unmount();
  }
});

test("an empty numeric action draft stays open and never sends a write", async () => {
  const save = mock(async (_value: NamedAction) => {});
  const close = mock(() => {});
  const ui = render(
    <TooltipProvider>
      <ActionForm
        detail={detail}
        initial={{ id: crypto.randomUUID(), name: "Set amount", set: { [column.id]: 1 } }}
        pending={false}
        error={null}
        onClose={close}
        onSave={save}
      />
    </TooltipProvider>,
  );
  try {
    fireEvent.change(ui.getByLabelText("Amount"), { target: { value: "" } });
    fireEvent.submit(ui.getByRole("form", { name: "Edit action" }));
    await waitFor(() =>
      expect(ui.getByRole("alert").textContent).toBe("Enter a number for Amount."),
    );
    expect(save).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});
