import type { OperatorDirectoryUser } from "@substrate/contracts/operator";

import { useState } from "react";

import { UsersTable } from "./users-table";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test("page selection excludes the signed-in user and already banned users", () => {
  const users: OperatorDirectoryUser[] = ["Operator", "Bob", "Alice", "Banned"].map((name) => ({
    id: name.toLowerCase(),
    name,
    email: `${name}@example.com`,
    banned: name === "Banned",
    banReason: null,
    memberships: [],
  }));
  function Table() {
    const [selectedIds, setSelectedIds] = useState(new Set<string>());
    return (
      <UsersTable
        users={users}
        viewerId="operator"
        actionsDisabled={false}
        selectedIds={selectedIds}
        onSelect={(user) =>
          setSelectedIds((current) => {
            const next = new Set(current);
            if (next.has(user.id)) next.delete(user.id);
            else next.add(user.id);
            return next;
          })
        }
        onSelectPage={(selected) => setSelectedIds(new Set(selected.map((user) => user.id)))}
        onBan={() => {}}
        loading={false}
        fetching={false}
        error={null}
        onRetry={() => {}}
      />
    );
  }
  const view = render(<Table />);
  expect(view.getByRole("button", { name: "Select Operator" }).hasAttribute("disabled")).toBe(true);
  expect(view.getByRole("button", { name: "Select Banned" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "Select Bob" }));
  expect(
    view
      .getByRole("button", { name: "Select all users on this page" })
      .getAttribute("aria-pressed"),
  ).toBe("mixed");
  fireEvent.click(view.getByRole("button", { name: "Select all users on this page" }));
  expect(view.getByRole("button", { name: "Select Bob" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(view.getByRole("button", { name: "Select Alice" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(view.getByRole("button", { name: "Select Operator" }).getAttribute("aria-pressed")).toBe(
    "false",
  );
  expect(view.getByRole("button", { name: "Select Banned" }).getAttribute("aria-pressed")).toBe(
    "false",
  );
});
