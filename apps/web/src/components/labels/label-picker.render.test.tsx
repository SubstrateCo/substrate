import type { LabelMutation } from "@substrate/contracts/labels";

import { useMutation } from "@tanstack/react-query";

import type { ComponentProps } from "react";

import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { fireEvent, render, waitFor } = await import("@testing-library/react");
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ to, ...props }: ComponentProps<"a"> & { to: string }) => <a href={to} {...props} />,
}));
const create = mock(async (_input: LabelMutation) => ({ id: "new" }));
await mock.module("@/queries/labels", () => ({
  useLabels: () => ({
    data: [
      { id: "old", name: "Legacy", color: "#654321", archived: true },
      { id: "unused", name: "Retired", color: "#123456", archived: true },
    ],
  }),
  useLabelMutation: () => useMutation({ mutationFn: create }),
}));
const { LabelPicker } = await import("./label-picker");

test("inline label creation keeps existing labels without submitting the enclosing record", async () => {
  const Providers = await appProviders({ scope: { organizationId: "org", userId: "user" } });
  const submit = mock();
  const change = mock();
  const view = render(
    <Providers>
      <form onSubmit={submit}>
        <LabelPicker organizationId="org" value={["old"]} onChange={change} />
      </form>
    </Providers>,
  );
  try {
    fireEvent.keyDown(view.getByRole("button", { name: "Edit labels" }), { key: "Enter" });
    expect(view.queryByText("Retired")).toBeNull();
    expect(
      view.getByRole("menuitemcheckbox", { name: /Legacy/ }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(view.getByText("New label"));
    const name = await view.findByRole("textbox", { name: "Label name" });
    fireEvent.change(name, { target: { value: " Retired " } });
    fireEvent.click(view.getByRole("button", { name: "Create label" }));
    expect(view.getByText(/already exists in this workspace/)).toBeTruthy();
    fireEvent.change(name, { target: { value: " Bug " } });
    const color = view.getByRole("textbox", { name: "Color" });
    fireEvent.change(color, { target: { value: "#abc" } });
    fireEvent.click(view.getByRole("button", { name: "Create label" }));
    expect(view.getByText(/Use a six-digit hex color/)).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    fireEvent.change(color, { target: { value: "#aB12Cd" } });
    fireEvent.click(view.getByRole("button", { name: "Create label" }));
    await waitFor(() => expect(change).toHaveBeenLastCalledWith(["old", "new"]));
    expect(create.mock.calls[0]?.[0]).toEqual({ action: "create", name: "Bug", color: "#aB12Cd" });
    expect(submit).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    Providers.client.clear();
  }
});
