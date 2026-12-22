import { createAgent } from "../test-support/agents/agent-work";
import { test, visit } from "../test-support/fixtures";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { z } from "zod";

const created = z.object({ data: z.object({ id: z.uuid() }) });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Agents", exact: true });

async function createAssistant(request: APIRequestContext) {
  const name = `Muse ${crypto.randomUUID()}`;
  // An assistant is an agent of kind external: the agents' routes create it.
  const response = await request.post("/api/v1/agents/actors/external", {
    data: { provider: "muse", name },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return { ...created.parse(await response.json()).data, name };
}

test("a link with an assistant id opens the assistant's settings, not 'Agent unavailable'", async ({
  account,
  client,
}) => {
  const assistant = await createAssistant(account.request);
  const user = await client(account);

  // Message authors and mentions link every agent actor by its id, assistants included.
  await visit(user, undefined, "/agents", { agentId: assistant.id });

  await expect(user.page).toHaveURL(new RegExp(`[?&]assistantId=${assistant.id}`));
  await expect(user.page).not.toHaveURL(/[?&]agentId=/);
  await expect(
    user.page.getByRole("region", { name: "External assistant", exact: true }),
  ).toBeVisible();
  await expect(
    user.page.getByRole("heading", { level: 1, name: new RegExp(assistant.name) }),
  ).toBeVisible();
  await expect(user.page.getByRole("heading", { name: "Agent unavailable" })).toHaveCount(0);
});

test("one agents list fills both sidebar groups, and each kind's settings show only its own", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const assistant = await createAssistant(account.request);
  const user = await client(account);
  const lists: string[] = [];
  user.page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/agents/list") || path.startsWith("/api/v1/external-assistants/"))
      lists.push(path);
  });

  await visit(user, undefined, "/agents");
  const yours = sidebar(user.page).getByRole("region", { name: "Your agents" });
  const assistants = sidebar(user.page).getByRole("region", { name: "External assistants" });
  await expect(yours.getByRole("link", { name: agent.name })).toBeVisible();
  await expect(assistants.getByRole("link", { name: new RegExp(assistant.name) })).toBeVisible();
  // Each kind shows in its own group only.
  await expect(yours.getByRole("link", { name: new RegExp(assistant.name) })).toHaveCount(0);
  await expect(assistants.getByRole("link", { name: agent.name })).toHaveCount(0);
  // Both groups come from the agents' one list; no request reads a second one.
  expect(lists.filter((path) => path.startsWith("/api/v1/external-assistants/"))).toEqual([]);
  expect(lists.filter((path) => path.endsWith("/agents/list")).length).toBeGreaterThan(0);

  // An assistant's settings show its connection and no harness settings.
  await assistants.getByRole("link", { name: new RegExp(assistant.name) }).click();
  const external = user.page.getByRole("region", { name: "External assistant", exact: true });
  await expect(external.getByRole("tab", { name: "Subscriptions" })).toBeVisible();
  await external.getByRole("tab", { name: "Settings" }).click();
  await external.getByRole("link", { name: "Connection", exact: true }).click();
  await expect(external.getByRole("region", { name: "Connection", exact: true })).toBeVisible();
  for (const harnessSetting of ["Model", "Memory model", "Running", "Routines", "Memory"])
    await expect(external.getByText(harnessSetting, { exact: true })).toHaveCount(0);

  // An agent's settings show no connection settings.
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
  const settings = user.page.getByRole("region", { name: "Agent settings", exact: true });
  await expect(settings.getByText("Model", { exact: true }).first()).toBeVisible();
  for (const connectionSetting of ["Connection", "Setup steps", "Account label (optional)"])
    await expect(settings.getByText(connectionSetting, { exact: true })).toHaveCount(0);
});

test("renaming either kind saves through the same agents route", async ({ account, client }) => {
  const agent = await createAgent(account);
  const assistant = await createAssistant(account.request);
  const user = await client(account);
  const savedThrough = async (save: () => Promise<void>) => {
    const request = user.page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname.startsWith("/api/v1/agents/actors/"),
    );
    await save();
    return new URL((await request).url()).pathname;
  };

  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
  const settings = user.page.getByRole("region", { name: "Agent settings", exact: true });
  const agentRoute = await savedThrough(async () => {
    await settings.getByRole("textbox", { name: "Agent name" }).fill(`${agent.name} renamed`);
    await settings.getByRole("button", { name: "Save", exact: true }).click();
  });
  await expect(
    sidebar(user.page).getByRole("link", { name: `${agent.name} renamed` }),
  ).toBeVisible();

  await visit(user, undefined, "/agents", { assistantId: assistant.id });
  const external = user.page.getByRole("region", { name: "External assistant", exact: true });
  await external.getByRole("tab", { name: "Settings" }).click();
  const assistantRoute = await savedThrough(async () => {
    await external
      .getByRole("textbox", { name: "Name", exact: true })
      .fill(`${assistant.name} renamed`);
    await external.getByRole("button", { name: "Save", exact: true }).click();
  });
  await expect(
    user.page.getByRole("heading", { level: 1, name: new RegExp(`${assistant.name} renamed`) }),
  ).toBeVisible();

  // One write for the fields every agent has, whatever its kind.
  expect(assistantRoute).toBe(agentRoute);
  expect(agentRoute).toBe("/api/v1/agents/actors/update");
});
