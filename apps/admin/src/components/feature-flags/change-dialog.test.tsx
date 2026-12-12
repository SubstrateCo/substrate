import type { FlagWrite } from "@substrate/contracts/feature-flags";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorContext } from "@/components/auth/operator-context";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const writes: FlagWrite[] = [];
const api = await import("@/api/feature-flags");
await mock.module("@/api/feature-flags", () => ({
  ...api,
  writeFlag: async (key: string, input: FlagWrite) => {
    writes.push(input);
    return { key };
  },
}));
const { ChangeDialog } = await import("./change-dialog");
afterEach(cleanup);

test("Inherit clears an explicit member denial without changing the organization", async () => {
  const user = { id: "operator", name: "Operator", email: "operator@example.com" };
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <OperatorContext.Provider
        value={{ user, role: "operator", twoFactorEnabled: true, mfaVerified: true }}
      >
        <ChangeDialog
          edit={{
            action: "override",
            flag: {
              key: "tasks.timeline",
              name: "Timeline",
              description: "",
              defaultEnabled: false,
              archivedAt: null,
              organizationCount: 1,
              memberCount: 1,
            },
            organizationId: "acme",
            userId: "alice",
            label: "Alice",
            enabled: false,
            inherited: true,
          }}
          close={() => {}}
          saved={() => {}}
        />
      </OperatorContext.Provider>
    </QueryClientProvider>,
  );
  fireEvent.change(view.getByLabelText("Override"), { target: { value: "null" } });
  fireEvent.change(view.getByLabelText("Reason for change"), {
    target: { value: "Pilot complete" },
  });
  fireEvent.click(view.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        expectedUserId: "operator",
        reason: "Pilot complete",
        change: { action: "override", organizationId: "acme", userId: "alice", enabled: null },
      },
    ]),
  );
});
