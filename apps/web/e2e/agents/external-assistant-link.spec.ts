import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

const created = z.object({ data: z.object({ id: z.uuid() }) });

test("a link with an assistant id opens the assistant's settings, not 'Agent unavailable'", async ({
  account,
  client,
}) => {
  const name = `Muse ${crypto.randomUUID()}`;
  const response = await account.request.post("/api/v1/external-assistants/create", {
    data: { provider: "muse", name },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { data: assistant } = created.parse(await response.json());
  const user = await client(account);

  // Message authors and mentions link every agent actor by its id, assistants included.
  await visit(user, undefined, "/agents", { agentId: assistant.id });

  await expect(user.page).toHaveURL(new RegExp(`[?&]assistantId=${assistant.id}`));
  await expect(user.page).not.toHaveURL(/[?&]agentId=/);
  await expect(
    user.page.getByRole("region", { name: "External assistant", exact: true }),
  ).toBeVisible();
  await expect(user.page.getByRole("heading", { level: 1, name: new RegExp(name) })).toBeVisible();
  await expect(user.page.getByRole("heading", { name: "Agent unavailable" })).toHaveCount(0);
});
