import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Definition, Detail } from "@/api/feature-flags";
import { OperatorContext } from "@/components/auth/operator-context";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const organizations = [
  { id: "org-other", name: "Acme Alpha", slug: "acme-alpha" },
  { id: "org-acme", name: "Acme", slug: "acme" },
];
let lookupOrganizations = organizations;
const lookups: string[] = [];
let lookupError = false;
const operatorApi = await import("@/api/operator");
await mock.module("@/api/operator", () => ({
  ...operatorApi,
  lookupOrganizations: async (query: string) => {
    lookups.push(query);
    if (lookupError) throw new Error("Organization lookup failed.");
    return { organizations: lookupOrganizations, total: lookupOrganizations.length };
  },
}));
const flagApi = await import("@/api/feature-flags");
await mock.module("@/api/feature-flags", () => ({
  ...flagApi,
  organizationFlags: async () => ({ members: [] }),
}));
const { Assignments } = await import("./assignments");
const flag: Definition = {
  key: "tasks.timeline",
  name: "Timeline",
  description: "",
  defaultEnabled: false,
  archivedAt: null,
  organizationCount: 0,
  memberCount: 0,
};
const detail: Detail = { organizations: [], users: [], history: [] };

afterEach(() => {
  cleanup();
  lookups.length = 0;
  lookupError = false;
  lookupOrganizations = organizations;
});

function setup(organizationId?: string) {
  const edit = mock(() => {});
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <OperatorContext
        value={{
          user: { id: "operator", name: "Operator", email: "operator@example.com" },
          role: "operator",
          twoFactorEnabled: true,
          mfaVerified: true,
        }}
      >
        <Assignments flag={flag} detail={detail} organizationId={organizationId} edit={edit} />
      </OperatorContext>
    </QueryClientProvider>,
  );
  return { ...view, edit, client };
}

test("an empty organization search cannot create an override", () => {
  const view = setup();
  expect(view.queryByRole("button", { name: "Add override" })).toBeNull();
  expect(lookups).toEqual([]);
  view.client.clear();
});

test.each(["ac", "acme-al"] as const)(
  "the partial organization search %s cannot create an override",
  async (query) => {
    const view = setup();
    fireEvent.change(view.getByLabelText("Organization ID or slug"), {
      target: { value: query },
    });
    fireEvent.submit(view.getByRole("button", { name: "Find organization" }).closest("form")!);
    await waitFor(() => expect(lookups).toContain(query));
    await view.findByText("No organization found. Enter an exact organization ID or slug.");
    expect(view.queryByRole("button", { name: "Add override" })).toBeNull();
    expect(view.edit).not.toHaveBeenCalled();
    view.client.clear();
  },
);

test.each(["acme", "org-acme"] as const)(
  "an exact %s match wins over an earlier partial match",
  async (query) => {
    const view = setup();
    fireEvent.change(view.getByLabelText("Organization ID or slug"), { target: { value: query } });
    fireEvent.submit(view.getByRole("button", { name: "Find organization" }).closest("form")!);
    fireEvent.click(await view.findByRole("button", { name: "Add override" }));
    expect(view.edit).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-acme", label: "acme", userId: null }),
    );
    view.client.clear();
  },
);

test("an organization-scoped editor keeps its explicit organization", async () => {
  const view = setup("org-acme");
  fireEvent.click(await view.findByRole("button", { name: "Add override" }));
  expect(view.edit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-acme" }));
  view.client.clear();
});

test.each(["", "acme-alpha", "acme "] as const)(
  "editing the organization draft to %j clears the prior target until a new lookup is submitted",
  async (draft) => {
    const view = setup();
    const input = view.getByLabelText("Organization ID or slug");
    const form = view.getByRole("button", { name: "Find organization" }).closest("form")!;
    fireEvent.change(input, { target: { value: "acme" } });
    fireEvent.submit(form);
    await view.findByRole("button", { name: "Add override" });
    fireEvent.change(input, { target: { value: draft } });
    expect(view.queryByRole("button", { name: "Add override" })).toBeNull();
    expect(view.queryByLabelText("Search members")).toBeNull();
    expect(view.edit).not.toHaveBeenCalled();
    expect(lookups).toEqual(["acme"]);
    fireEvent.change(input, { target: { value: "acme-alpha" } });
    fireEvent.submit(form);
    fireEvent.click(await view.findByRole("button", { name: "Add override" }));
    expect(view.edit).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-other", label: "acme-alpha" }),
    );
    view.client.clear();
  },
);

test("an ID/slug collision never guesses a target and a new exact lookup restores selection", async () => {
  lookupOrganizations = [
    ...organizations,
    { id: "acme", name: "Different organization", slug: "different-organization" },
  ];
  const view = setup();
  const input = view.getByLabelText("Organization ID or slug");
  const form = view.getByRole("button", { name: "Find organization" }).closest("form")!;
  fireEvent.change(input, { target: { value: "acme" } });
  fireEvent.submit(form);
  await view.findByText("No organization found. Enter an exact organization ID or slug.");
  expect(view.queryByRole("button", { name: "Add override" })).toBeNull();
  expect(view.edit).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "org-acme" } });
  fireEvent.submit(form);
  fireEvent.click(await view.findByRole("button", { name: "Add override" }));
  expect(view.edit).toHaveBeenCalledWith(
    expect.objectContaining({ organizationId: "org-acme", label: "acme" }),
  );
  view.client.clear();
});

test("a failed lookup refresh cannot leave a cached organization actionable", async () => {
  const view = setup("org-acme");
  await view.findByRole("button", { name: "Add override" });
  lookupError = true;
  await view.client.invalidateQueries({ queryKey: ["operator", "operator", "lookup"] });
  await view.findByRole("alert");
  expect(view.queryByRole("button", { name: "Add override" })).toBeNull();
  expect(view.edit).not.toHaveBeenCalled();
  lookupError = false;
  await view.client.invalidateQueries({ queryKey: ["operator", "operator", "lookup"] });
  fireEvent.click(await view.findByRole("button", { name: "Add override" }));
  expect(view.edit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-acme" }));
  view.client.clear();
});
