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

test("both agent kinds share the catalog request without loading a second assistant catalog", async ({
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
  expect(lists.filter((path) => path.startsWith("/api/v1/external-assistants/"))).toEqual([]);
  expect(lists.filter((path) => path.endsWith("/agents/list")).length).toBeGreaterThan(0);
});
