import "@/components/test-support";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const deletions: string[] = [];
await mock.module("@/queries/organizations/mutations", () => ({
  useDeleteOrganization: (organizationId: string) => ({
    isPending: false,
    error: null,
    reset: () => {},
    mutate: () => deletions.push(organizationId),
  }),
}));

const { OrganizationDangerZone } = await import("./organization-danger-zone");

test("workspace deletion needs confirmation and cancel leaves the workspace intact", async () => {
  deletions.length = 0;
  const view = render(<OrganizationDangerZone organizationId="workspace-to-delete" />);
  try {
    fireEvent.click(view.getByRole("button", { name: "Delete workspace" }));
    let dialog = within(await view.findByRole("dialog"));
    expect(deletions).toEqual([]);
    expect(dialog.getByText(/Deletion starts immediately/)).toBeTruthy();
    expect(dialog.getByText(/There is no recovery period/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(deletions).toEqual([]);
    fireEvent.click(view.getByRole("button", { name: "Delete workspace" }));
    dialog = within(await view.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Delete workspace" }));
    expect(deletions).toEqual(["workspace-to-delete"]);
  } finally {
    view.unmount();
  }
});
