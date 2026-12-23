import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorContext } from "@/components/auth/operator-context";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const person = {
  id: "bob",
  name: "Bob",
  email: "bob@example.com",
  banned: false,
  banReason: null,
  memberships: [],
};
let blockers: string[] = [];
const bans: unknown[] = [];
const deletions: unknown[] = [];
const api = await import("@/api/operator");
await mock.module("@/api/operator", () => ({
  ...api,
  readBanImpact: async () => ({ user: person, blockers, agents: 2, calendars: 1 }),
  banUser: async (id: string, input: Parameters<typeof api.banUser>[1]) => {
    bans.push({ id, input });
    return null;
  },
  readDeletionImpact: async () => ({
    id: "org",
    name: "Acme",
    slug: "acme",
    members: 3,
    records: 4,
    agents: 2,
    files: 5,
  }),
  deleteOrganization: async (id: string, input: Parameters<typeof api.deleteOrganization>[1]) => {
    deletions.push({ id, input });
    return { objectsRemoved: false };
  },
}));
const { BanUserDialog } = await import("./ban-user-dialog");
const { DeleteOrganizationDialog } = await import("../organizations/delete-organization-dialog");

afterEach(() => {
  cleanup();
  blockers = [];
  bans.length = 0;
  deletions.length = 0;
});

function wrap(children: React.ReactNode) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        })
      }
    >
      <OperatorContext
        value={{
          user: { id: "operator", name: "Operator", email: "operator@example.com" },
          role: "operator",
          twoFactorEnabled: true,
          mfaVerified: true,
        }}
      >
        {children}
      </OperatorContext>
    </QueryClientProvider>
  );
}

test("a ban requires exact email and a reason, and binds the operator identity", async () => {
  const close = mock(() => {});
  const view = render(wrap(<BanUserDialog user={person} onClose={close} />));
  const impact = await view.findByLabelText("Affected resources");
  expect(
    within(impact)
      .getAllByRole("term")
      .map((item) => item.textContent),
  ).toEqual(["Workspaces", "Agents", "Calendars"]);
  expect(
    within(impact)
      .getAllByRole("definition")
      .map((item) => item.textContent),
  ).toEqual(["0", "2", "1"]);
  const confirm = view.getByRole("button", { name: "Ban user" });
  expect(confirm.hasAttribute("disabled")).toBe(true);
  fireEvent.change(view.getByLabelText("Reason"), { target: { value: "Closed by request" } });
  fireEvent.change(view.getByLabelText("Type bob@example.com to confirm"), {
    target: { value: "wrong@example.com" },
  });
  expect(confirm.hasAttribute("disabled")).toBe(true);
  fireEvent.change(view.getByLabelText("Type bob@example.com to confirm"), {
    target: { value: person.email },
  });
  await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(bans).toEqual([
      {
        id: "bob",
        input: {
          expectedUserId: "operator",
          confirmation: person.email,
          reason: "Closed by request",
        },
      },
    ]),
  );
  await waitFor(() => expect(close).toHaveBeenCalled());
});

test("ownership blockers cannot be bypassed by filling the confirmation fields", async () => {
  blockers = ["Transfer organization ownership first: Acme."];
  const view = render(wrap(<BanUserDialog user={person} onClose={() => {}} />));
  await view.findByText(blockers[0]!);
  fireEvent.change(view.getByLabelText("Reason"), { target: { value: "Closed" } });
  fireEvent.change(view.getByLabelText("Type bob@example.com to confirm"), {
    target: { value: person.email },
  });
  expect(view.getByRole("button", { name: "Ban user" }).hasAttribute("disabled")).toBe(true);
  expect(bans).toEqual([]);
});

test("organization deletion requires slug confirmation and reports pending object cleanup", async () => {
  const deleted = mock((_objectsRemoved: boolean) => {});
  const view = render(
    wrap(
      <DeleteOrganizationDialog
        organization={{ id: "org", name: "Acme", slug: "acme" }}
        onClose={() => {}}
        onDeleted={deleted}
      />,
    ),
  );
  const impact = await view.findByLabelText("Affected resources");
  expect(
    within(impact)
      .getAllByRole("term")
      .map((item) => item.textContent),
  ).toEqual(["Members", "Records", "Agents", "Files"]);
  expect(
    within(impact)
      .getAllByRole("definition")
      .map((item) => item.textContent),
  ).toEqual(["3", "4", "2", "5"]);
  const confirm = view.getByRole("button", { name: "Delete organization" });
  fireEvent.change(view.getByLabelText("Reason"), { target: { value: "Test workspace" } });
  expect(confirm.hasAttribute("disabled")).toBe(true);
  fireEvent.change(view.getByLabelText("Type acme to confirm"), { target: { value: "acme" } });
  await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(deletions).toEqual([
      {
        id: "org",
        input: { expectedUserId: "operator", confirmation: "acme", reason: "Test workspace" },
      },
    ]),
  );
  await waitFor(() => expect(deleted).toHaveBeenCalledWith(false));
});
