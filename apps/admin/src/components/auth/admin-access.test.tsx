import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const session = { data: null, isPending: false, error: null };
await mock.module("@/api/auth/client", () => ({
  authClient: { useSession: () => session },
}));
await mock.module("@/components/auth/sign-in", () => ({
  SignIn: ({ onSecondFactor }: { onSecondFactor: () => void }) => (
    <Button onClick={onSecondFactor}>Sign in</Button>
  ),
}));
await mock.module("@/components/auth/second-factor", () => ({
  SecondFactor: ({ onCancel }: { onCancel: () => void }) => {
    const [code, setCode] = useState("");
    return (
      <div>
        <Input
          aria-label="Authenticator code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <Button onClick={onCancel}>Back to sign in</Button>
      </div>
    );
  },
}));

const { AdminAccess } = await import("./admin-access");

afterEach(() => {
  cleanup();
  session.isPending = false;
});

test("a session refresh during the MFA challenge does not discard the challenge or entered code", () => {
  const client = new QueryClient();
  const app = () => (
    <QueryClientProvider client={client}>
      <AdminAccess>Private workspace data</AdminAccess>
    </QueryClientProvider>
  );
  const view = render(app());
  fireEvent.click(view.getByRole("button", { name: "Sign in" }));
  fireEvent.change(view.getByLabelText("Authenticator code"), { target: { value: "123456" } });

  session.isPending = true;
  view.rerender(app());
  expect(view.getByLabelText("Authenticator code")).toBe(view.getByDisplayValue("123456"));
  expect(view.queryByText("Private workspace data")).toBeNull();

  session.isPending = false;
  view.rerender(app());
  expect(view.getByLabelText("Authenticator code")).toBe(view.getByDisplayValue("123456"));
  fireEvent.click(view.getByRole("button", { name: "Back to sign in" }));
  expect(view.queryByLabelText("Authenticator code")).toBeNull();
  expect(view.getByRole("button", { name: "Sign in" })).toBeTruthy();
});
