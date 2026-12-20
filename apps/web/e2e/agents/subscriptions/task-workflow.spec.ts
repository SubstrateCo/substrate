import { taskVariantCondition } from "@substrate/contracts/agent-work";
import { projectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { createAgent } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { project } from "../../test-support/tasks";
import { expect } from "@playwright/test";
import { z } from "zod";

const savedSubscription = z.object({ data: z.object({ id: z.uuid() }) });
const subscriptions = z.object({
  data: z.array(
    z.object({
      id: z.uuid(),
      instructions: z.string(),
      groups: z.array(z.string()),
      taskStatus: z.string().nullable(),
      taskVariant: taskVariantCondition.optional(),
    }),
  ),
});

test("editing instructions does not lose a saved project task type or its exact same-category state filter after reload", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const defaultAgent = await createAgent(account);
  // A non-default agent uses the product's existing subscription form fallback.
  // No model turn or simulated network failure is needed to reach the editor.
  const madeDefault = await account.request.post("/api/v1/agents/actors/update", {
    data: { id: defaultAgent.id, isDefault: true },
  });
  expect(madeDefault.ok(), await madeDefault.text()).toBe(true);

  const target = await project(account);
  const configurationPath = `/api/v1/tasks/projects/${target.entityId}/task-configuration`;
  const params = { organizationId: account.organizationId };
  const initialResponse = await account.request.get(configurationPath, { params });
  expect(initialResponse.ok(), await initialResponse.text()).toBe(true);
  const initial = projectTaskConfiguration.parse(await initialResponse.json());
  const variant = initial.catalog.variants[0]!;
  const lifecycle = initial.catalog.lifecycles[0]!;
  variant.name = "Code change";
  const implementation = {
    id: crypto.randomUUID(),
    name: "Implementation",
    category: "in_progress" as const,
  };
  const review = {
    id: crypto.randomUUID(),
    name: "Peer review",
    category: "in_progress" as const,
  };
  lifecycle.states.push(implementation, review);
  const publishedResponse = await account.request.put(configurationPath, {
    params,
    data: {
      expectedRevision: initial.revision,
      catalog: initial.catalog,
      layouts: initial.layouts,
      layoutByVariant: initial.layoutByVariant,
      positions: initial.positions,
      fields: initial.fields,
    },
  });
  expect(publishedResponse.ok(), await publishedResponse.text()).toBe(true);
  const published = projectTaskConfiguration.parse(await publishedResponse.json());
  const taskVariant = {
    variantId: variant.id,
    expectedRevision: published.catalogRevision,
    fromStateId: implementation.id,
    toStateId: review.id,
  };
  const createdResponse = await account.request.post("/api/v1/agent-work/subscriptions", {
    data: {
      ...params,
      userAgentId: agent.id,
      scope: "container",
      recordId: target.entityId,
      events: ["content"],
      taskVariant,
      instructions: "Report changes that enter peer review.",
    },
  });
  expect(createdResponse.ok(), await createdResponse.text()).toBe(true);
  const saved = savedSubscription.parse(await createdResponse.json()).data;

  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents", {
    agentId: agent.id,
    view: "subscriptions",
    subscriptionId: saved.id,
  });
  const name = `Everything in ${target.name}`;
  const edit = page.getByRole("button", { name: `Edit ${name}`, exact: true });
  const dialog = page.getByRole("dialog", { name: `Edit ${name}`, exact: true });
  const expectSavedWorkflow = async () => {
    await expect(
      dialog.getByRole("combobox", { name: "Task type (optional)", exact: true }),
    ).toHaveText("Code change");
    await expect(
      dialog.getByRole("combobox", { name: "From workflow state (optional)", exact: true }),
    ).toHaveText("Implementation");
    await expect(
      dialog.getByRole("combobox", { name: "To workflow state (optional)", exact: true }),
    ).toHaveText("Peer review");
  };
  await edit.click();
  await expectSavedWorkflow();
  const instructions = "Report the peer review transition with a short summary.";
  await dialog.getByRole("textbox", { name: "What should it do?", exact: true }).fill(instructions);
  const saving = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      new URL(response.url()).pathname === `/api/v1/agent-work/subscriptions/${saved.id}`,
  );
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const savedResponse = await saving;
  expect(savedResponse.ok(), await savedResponse.text()).toBe(true);
  await expect(dialog).toHaveCount(0);

  const listResponse = await account.request.get("/api/v1/agent-work/subscriptions", {
    params: { ...params, userAgentId: agent.id },
  });
  expect(listResponse.ok(), await listResponse.text()).toBe(true);
  const persisted = subscriptions
    .parse(await listResponse.json())
    .data.find((subscription) => subscription.id === saved.id);
  expect(persisted).toMatchObject({
    instructions,
    groups: ["content"],
    taskStatus: null,
    taskVariant,
  });
  await page.reload();
  await edit.click();
  await expectSavedWorkflow();
  await expect(
    dialog.getByRole("textbox", { name: "What should it do?", exact: true }),
  ).toHaveValue(instructions);
});
