import { ApiError } from "@substrate/contracts/http-result";

import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

let failure: Error | undefined;
const api = await import("@/api/files/attachments");
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useBlocker: () => ({ status: "idle" }),
}));
await mock.module("@/api/files/attachments", () => ({
  ...api,
  listRecordAttachments: async () => {
    if (failure) throw failure;
    return [];
  },
}));
const { RecordAttachments } = await import("./record-attachments");
const { queryKeys } = await import("@/queries/keys");
afterEach(cleanup);

test("attachment read errors remain retryable after reopening without enabling unread writes", async () => {
  const { Providers, client } = await appProviders({
    scope: { userId: "user", organizationId: "org" },
  });
  failure = new Error("offline");
  const page = () => (
    <Providers>
      <RecordAttachments entityType="task" entityId="task" canEdit />
    </Providers>
  );
  let view = render(page());
  await waitFor(() => expect(view.getByRole("button", { name: "Try again" })).toBeDefined());
  expect(view.getByRole("button", { name: "Attach files" }).hasAttribute("disabled")).toBe(true);
  view.unmount();
  view = render(page());
  await waitFor(() => expect(view.getByRole("button", { name: "Try again" })).toBeDefined());
  failure = undefined;
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Attach files" }).hasAttribute("disabled")).toBe(false),
  );
  failure = new ApiError("FORBIDDEN", "denied", 403);
  await client.invalidateQueries({ queryKey: queryKeys.recordAttachments("org", "task") });
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Attach files" }).hasAttribute("disabled")).toBe(true),
  );
  expect(view.queryByRole("button", { name: "Try again" })).toBeNull();
  client.clear();
});
