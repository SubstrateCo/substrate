import { useState } from "react";

import { UserStatusFilter } from "./user-status-filter";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test("the status filter can be removed to show all users", () => {
  function Filter() {
    const [status, setStatus] = useState<"all" | "active" | "banned">("banned");
    return <UserStatusFilter value={status} onChange={setStatus} />;
  }
  const view = render(<Filter />);
  expect(view.getByRole("button", { name: "Account status: Banned" })).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Remove account status filter" }));
  expect(view.getByRole("button", { name: "Account status: All users" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Remove account status filter" })).toBeNull();
});

test("choosing a menu value applies the account status filter", async () => {
  function Filter() {
    const [status, setStatus] = useState<"all" | "active" | "banned">("all");
    return <UserStatusFilter value={status} onChange={setStatus} />;
  }
  const view = render(<Filter />);
  fireEvent.pointerDown(view.getByRole("button", { name: "Account status: All users" }), {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  const banned = await view.findByRole("menuitemradio", { name: "Banned" });
  fireEvent.click(banned);
  expect(view.getByRole("button", { name: "Account status: Banned" })).toBeTruthy();
});
