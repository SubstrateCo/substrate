import "@/components/test-support";
import { authError } from "@substrate/contracts/auth/error";

import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";

import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

type PasswordInput = { currentPassword: string; newPassword: string };
const submitted: PasswordInput[] = [];
let fail = true;
await mock.module("@/queries/auth/password", () => ({
  useChangePassword: () =>
    useMutation({
      gcTime: 0,
      mutationFn: async (input: PasswordInput) => {
        submitted.push(input);
        if (fail) throw authError({ code: "INVALID_PASSWORD" });
      },
    }),
}));
const { PasswordSettings } = await import("./password-settings");

test("password confirmation revalidates edits and a failed change can be corrected without losing the form", async () => {
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <PasswordSettings />
    </QueryClientProvider>,
  );
  const input = (name: string) => {
    const node = ui.getByLabelText(name);
    if (!(node instanceof HTMLInputElement)) throw new Error(`Missing ${name} input`);
    return node;
  };
  const fill = async (name: string, value: string) => {
    await act(async () => {
      fireEvent.input(input(name), { target: { value } });
    });
  };
  try {
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Change password" }));
    });
    await fill("Current password", "wrong-password");
    await fill("New password", "new-password");
    await fill("Confirm new password", "different-password");
    expect(input("Confirm new password").validationMessage).toBe("The passwords don’t match.");
    await fill("New password", "different-password");
    expect(input("Confirm new password").validationMessage).toBe("");
    await fill("New password", "new-password");
    expect(input("Confirm new password").validationMessage).toBe("The passwords don’t match.");
    const form = ui.getByRole("dialog").querySelector("form");
    if (!form) throw new Error("Missing password form");
    await act(async () => {
      form.requestSubmit();
    });
    expect(submitted).toEqual([]);
    await fill("Confirm new password", "new-password");

    await act(async () => {
      fireEvent.submit(form);
    });
    await waitFor(() =>
      expect(ui.getByRole("alert").textContent).toContain("Your current password is incorrect."),
    );
    expect(input("New password").value).toBe("new-password");
    expect(submitted).toEqual([{ currentPassword: "wrong-password", newPassword: "new-password" }]);
    fail = false;
    await fill("Current password", "correct-password");
    await act(async () => {
      fireEvent.submit(form);
    });
    await waitFor(() => expect(ui.queryByRole("dialog")).toBeNull());
    expect(submitted).toEqual([
      { currentPassword: "wrong-password", newPassword: "new-password" },
      { currentPassword: "correct-password", newPassword: "new-password" },
    ]);
  } finally {
    ui.unmount();
    client.clear();
  }
});
