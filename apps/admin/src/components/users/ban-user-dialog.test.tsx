import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorContext } from "@/components/auth/operator-context";
import { operatorKeys } from "@/queries/operator/queries";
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
const blockedUsers = new Map<string, string[]>();
const failedUsers = new Set<string>();
let impactError = false;
const bans: { id: string; input: Parameters<typeof api.banUser>[1] }[] = [];
const deletions: unknown[] = [];
const api = await import("@/api/operator");
await mock.module("@/api/operator", () => ({
  ...api,
  readBanImpact: async (id: string) => {
    if (impactError) throw new Error("Impact refresh failed.");
    return {
      user: { ...person, id },
      blockers: blockedUsers.get(id) ?? blockers,
      agents: 2,
      calendars: 1,
    };
  },
  banUser: async (id: string, input: Parameters<typeof api.banUser>[1]) => {
    bans.push({ id, input });
    if (failedUsers.has(id)) throw new Error("Account ownership changed.");
    return null;
  },
  readDeletionImpact: async () => {
    if (impactError) throw new Error("Impact refresh failed.");
    return {
      id: "org",
      name: "Acme",
      slug: "acme",
      members: 3,
      records: 4,
      agents: 2,
      files: 5,
    };
  },
  deleteOrganization: async (id: string, input: Parameters<typeof api.deleteOrganization>[1]) => {
    deletions.push({ id, input });
    return { objectsRemoved: false };
  },
}));
const { BanUserDialog } = await import("./ban-user-dialog");
const { BulkBanUsersDialog } = await import("./bulk-ban-users-dialog");
const { DeleteOrganizationDialog } = await import("../organizations/delete-organization-dialog");

afterEach(() => {
  cleanup();
  blockers = [];
  blockedUsers.clear();
  failedUsers.clear();
  bans.length = 0;
  deletions.length = 0;
  impactError = false;
});

function wrap(
  children: React.ReactNode,
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  return (
    <QueryClientProvider client={client}>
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

test("a ban needs no typed fields and binds the selected account and operator identity", async () => {
  const close = mock(() => {});
  const banned = mock(() => {});
  const view = render(wrap(<BanUserDialog user={person} onClose={close} onBanned={banned} />));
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
  expect(view.queryByRole("textbox")).toBeNull();
  expect(view.getByText(person.email)).toBeTruthy();
  await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(bans).toEqual([
      {
        id: "bob",
        input: {
          expectedUserId: "operator",
          confirmation: person.email,
          reason: "Banned by operator.",
        },
      },
    ]),
  );
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(banned).toHaveBeenCalledTimes(1);
});

test("ownership blockers disable the ban action without typed confirmation", async () => {
  blockers = ["Transfer organization ownership first: Acme."];
  const view = render(wrap(<BanUserDialog user={person} onClose={() => {}} onBanned={() => {}} />));
  await view.findByText(blockers[0]!);
  expect(view.getByRole("button", { name: "Ban user" }).hasAttribute("disabled")).toBe(true);
});

test.each(["ban", "delete"] as const)(
  "%s confirmation stays blocked after a failed impact refresh with cached data",
  async (action) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      wrap(
        action === "ban" ? (
          <BanUserDialog user={person} onClose={() => {}} onBanned={() => {}} />
        ) : (
          <DeleteOrganizationDialog
            organization={{ id: "org", name: "Acme", slug: "acme" }}
            onClose={() => {}}
            onDeleted={() => {}}
          />
        ),
        client,
      ),
    );
    await view.findByLabelText("Affected resources");
    if (action === "delete") {
      fireEvent.change(view.getByLabelText("Reason"), { target: { value: "Test workspace" } });
      fireEvent.change(view.getByLabelText("Type acme to confirm"), { target: { value: "acme" } });
    }
    const confirm = view.getByRole("button", {
      name: action === "ban" ? "Ban user" : "Delete organization",
    });
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    impactError = true;
    await client.invalidateQueries({ queryKey: operatorKeys.all });
    await view.findByRole("alert");
    expect(view.getByLabelText("Affected resources")).toBeTruthy();
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(bans).toEqual([]);
    expect(deletions).toEqual([]);
    impactError = false;
    await client.invalidateQueries({ queryKey: operatorKeys.all });
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    client.clear();
  },
);

test("bulk bans bind each selected account and skip ownership blockers", async () => {
  const alice = { ...person, id: "alice", name: "Alice", email: "alice@example.com" };
  const owner = { ...person, id: "owner", name: "Owner", email: "owner@example.com" };
  blockedUsers.set(owner.id, ["Transfer ownership first."]);
  const completed: string[] = [];
  const view = render(
    wrap(
      <BulkBanUsersDialog
        users={[person, alice, owner]}
        onClose={() => {}}
        onBanned={(ids) => completed.push(...ids)}
      />,
    ),
  );
  await view.findByText("1 user will be skipped.");
  const confirm = view.getByRole("button", { name: "Ban 2 users" });
  await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
  expect(view.queryByRole("textbox")).toBeNull();
  expect(view.getByRole("dialog", { name: "Ban 3 users?" })).toBeTruthy();
  expect(view.queryByRole("list")).toBeNull();
  for (const user of [person, alice, owner]) {
    expect(view.queryByText(user.name)).toBeNull();
    expect(view.queryByText(user.email)).toBeNull();
  }
  fireEvent.click(confirm);
  await waitFor(() => expect(completed).toEqual(["bob", "alice"]));
  expect(bans).toEqual([
    {
      id: "bob",
      input: {
        expectedUserId: "operator",
        confirmation: person.email,
        reason: "Banned by operator.",
      },
    },
    {
      id: "alice",
      input: {
        expectedUserId: "operator",
        confirmation: alice.email,
        reason: "Banned by operator.",
      },
    },
  ]);
  expect(view.getByText("2 of 3 users banned.")).toBeTruthy();
});

test("bulk ban retries only failed accounts after a partial success", async () => {
  const alice = { ...person, id: "alice", name: "Alice", email: "alice@example.com" };
  failedUsers.add(alice.id);
  const close = mock(() => {});
  const completed: string[] = [];
  const view = render(
    wrap(
      <BulkBanUsersDialog
        users={[person, alice]}
        onClose={close}
        onBanned={(ids) => completed.push(...ids)}
      />,
    ),
  );
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Ban 2 users" }).hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(view.getByRole("button", { name: "Ban 2 users" }));
  await view.findByText("Couldn't ban this user. Try again.");
  expect(completed).toEqual(["bob"]);
  expect(close).not.toHaveBeenCalled();
  failedUsers.clear();
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Ban 1 user" }).hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(view.getByRole("button", { name: "Ban 1 user" }));
  await waitFor(() => expect(completed).toEqual(["bob", "alice"]));
  expect(bans.map((ban) => ban.id)).toEqual(["bob", "alice", "alice"]);
  await waitFor(() => expect(close).toHaveBeenCalled());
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
