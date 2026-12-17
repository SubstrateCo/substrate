import { result } from "../../../server/integration/test-support/api";
import { createCrm } from "../../../server/integration/test-support/crm";
import { createAgent } from "../test-support/agents/agent-work";
import { post, test, visit, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";

async function createDefaultAgent(account: Actor, name: string) {
  const agent = await createAgent(account, name);
  await result(
    await account.request.post("/api/v1/agents/actors/save", {
      data: {
        id: agent.id,
        name: agent.name,
        instructions: "Help with work",
        harness: "opencode",
        enabled: true,
        isDefault: true,
      },
    }),
  );
  return agent;
}

test("action prompts reuse the default agent DM without losing its draft or sending before review", async ({
  account,
  client,
}) => {
  const agent = await createDefaultAgent(account, "Workspace helper");
  const user = await client(account);
  await visit(user, undefined, "/tasks");
  await user.page.getByRole("button", { name: "New project", exact: true }).first().click();
  const editor = user.page.getByRole("textbox", { name: `Message ${agent.name}`, exact: true });
  await expect(editor).toContainText("Create a project");
  await expect(editor).toBeFocused();
  const dm = new URL(user.page.url()).searchParams.get("conversationId");
  expect(dm).toBeTruthy();
  await editor.fill("Keep my existing unsent work");

  // Use app navigation so this also tests the in-memory draft shared by the two apps.
  await user.page.getByRole("link", { name: "Tasks", exact: true }).click();
  await user.page.reload();
  await user.page.getByRole("button", { name: "New project", exact: true }).first().click();
  await expect(editor).toContainText("Keep my existing unsent work");
  await expect(editor).toContainText("Create a project");
  expect(new URL(user.page.url()).searchParams.get("conversationId")).toBe(dm);
  await expect(user.page.getByRole("article")).toHaveCount(0);
  await editor.press("ControlOrMeta+End");
  await editor.press("Enter");
  await expect(
    user.page.getByRole("article").filter({ hasText: "Keep my existing unsent work" }),
  ).toHaveCount(1);
});

test("contextual action chips retain their record IDs through editing and sending", async ({
  account,
  client,
}) => {
  const agent = await createDefaultAgent(account, "Customer helper");
  const contact = await createCrm(account, {
    action: "createContact",
    displayName: "Jamie Rivera",
  });
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    private: true,
    agentIds: [agent.id],
  });
  const user = await client(account);
  await visit(user, undefined, "/contacts", { record: contact.entityId });
  await user.page.getByRole("button", { name: "Add contact method", exact: true }).click();
  const editor = user.page.getByRole("textbox", { name: `Message ${agent.name}`, exact: true });
  await expect(editor).toContainText("Jamie Rivera");
  await expect(editor.locator("[data-reference-chip]")).toHaveCount(1);
  expect(new URL(user.page.url()).searchParams.get("conversationId")).toBe(dm.id);
  await editor.press("ControlOrMeta+End");
  await editor.pressSequentially("jamie@example.test");
  const sent = user.page.waitForRequest(
    (request) => request.url().endsWith("/messaging/messages") && request.method() === "POST",
  );
  await editor.press("Enter");
  expect((await sent).postDataJSON().body).toContain(`@[contact:${contact.entityId}]`);
  await expect(
    user.page.getByRole("article").filter({ hasText: "jamie@example.test" }),
  ).toHaveCount(1);
});

test("a default changed on another device does not send the next draft to the previous agent", async ({
  account,
  client,
}) => {
  const first = await createDefaultAgent(account, "First helper");
  const user = await client(account);
  await visit(user, undefined, "/tasks");
  const create = user.page.getByRole("button", { name: "New project", exact: true }).first();
  await create.click();
  const firstEditor = user.page.getByRole("textbox", {
    name: `Message ${first.name}`,
    exact: true,
  });
  await expect(firstEditor).toContainText("Create a project");
  const firstDm = new URL(user.page.url()).searchParams.get("conversationId");
  expect(firstDm).toBeTruthy();
  await firstEditor.fill("Keep this draft with First helper");
  await user.page.getByRole("link", { name: "Tasks", exact: true }).click();
  const next = await createDefaultAgent(account, "Next helper");
  const sends: string[] = [];
  user.page.on("request", (request) => {
    if (request.url().endsWith("/messaging/messages") && request.method() === "POST")
      sends.push(request.postData() ?? "");
  });
  await create.click();
  await expect(user.page.getByRole("textbox", { name: `Message ${next.name}` })).toContainText(
    "Create a project",
  );
  expect(new URL(user.page.url()).searchParams.get("conversationId")).not.toBe(firstDm);
  await expect(user.page.getByRole("article")).toHaveCount(0);
  await user.page.getByRole("link", { name: first.name, exact: true }).click();
  await expect(firstEditor).toHaveText("Keep this draft with First helper");
  expect(new URL(user.page.url()).searchParams.get("conversationId")).toBe(firstDm);
  expect(sends).toEqual([]);
});
