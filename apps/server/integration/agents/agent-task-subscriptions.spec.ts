import type {
  OwnerUpdateSubscriptionInput,
  SubscriptionView,
} from "@substrate/contracts/agent-work";
import {
  projectTaskConfiguration,
  publishProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { registerDevice } from "../test-support/agent-work";
import { result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("owner subscription HTTP edits preserve exact task workflow conditions across same-category transitions", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const organizationId = owner.organizationId;
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Workflow" });
  const configurationPath = `/api/v1/tasks/projects/${projectEntityId}/task-configuration`;
  const params = { organizationId };
  const configuration = projectTaskConfiguration.parse(
    await (await owner.request.get(configurationPath, { params })).json(),
  );
  const variantId = configuration.catalog.defaultVariantId!;
  const fromStateId = configuration.catalog.lifecycles[0]!.states.find(
    (state) => state.category === "in_progress",
  )!.id;
  const toStateId = crypto.randomUUID();
  configuration.catalog.lifecycles[0]!.states.push({
    id: toStateId,
    name: "Working",
    category: "in_progress",
  });
  const publishInput = {
    catalog: configuration.catalog,
    layouts: configuration.layouts,
    layoutByVariant: configuration.layoutByVariant,
    positions: configuration.positions,
    fields: configuration.fields,
    expectedRevision: configuration.revision,
  };
  const published = await owner.request.put(configurationPath, {
    params,
    headers: { origin: appOrigin },
    data: publishProjectTaskConfiguration.parse(publishInput),
  });
  expect(published.status(), await published.text()).toBe(200);
  const expectedRevision = projectTaskConfiguration.parse(await published.json()).catalogRevision;
  const installationId = crypto.randomUUID();
  await registerDevice(owner.request, installationId);
  const agent = await result<{ id: string }>(
    await owner.request.post("/api/v1/agents/actors/save", {
      headers: { origin: appOrigin, "x-substrate-installation": installationId },
      data: { name: "Reviewer", instructions: "Help", harness: "claude", enabled: true },
    }),
  );
  const taskEntityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Issue",
    variant: { variantId, stateId: fromStateId, expectedRevision, expectedVersion: 0 },
  });
  const input = {
    organizationId,
    userAgentId: agent.id,
    scope: "container",
    recordId: projectEntityId,
    events: ["content"],
    taskStatus: null,
    instructions: "Report workflow transitions.",
    taskVariant: { variantId, expectedRevision, fromStateId, toStateId },
  };
  const path = "/api/v1/agent-work/subscriptions";
  expect(
    (await member.request.post(path, { headers: { origin: appOrigin }, data: input })).status(),
  ).toBe(404);
  const saved = await result<SubscriptionView>(
    await owner.request.post(path, { headers: { origin: appOrigin }, data: input }),
  );
  expect(saved.taskVariant).toEqual(input.taskVariant);
  const edit = async (changes: OwnerUpdateSubscriptionInput["changes"]) =>
    result<SubscriptionView>(
      await owner.request.patch(`${path}/${saved.id}`, {
        headers: { origin: appOrigin },
        data: { organizationId, changes },
      }),
    );
  const edited = await edit({ instructions: "Send a concise transition report." });
  expect(edited.taskVariant).toEqual(input.taskVariant);
  const read = async () =>
    (
      await result<SubscriptionView[]>(
        await owner.request.get(path, { params: { organizationId, userAgentId: agent.id } }),
      )
    )[0]!;
  await result(
    await tasks.write(owner, {
      action: "updateTask",
      projectEntityId,
      taskEntityId,
      title: "Unrelated title change",
    }),
  );
  expect((await read()).figures.eventsMatched).toBe(0);
  await result(
    await tasks.write(owner, {
      action: "updateTask",
      projectEntityId,
      taskEntityId,
      variant: { variantId, stateId: toStateId, expectedRevision, expectedVersion: 1 },
    }),
  );
  const matched = await read();
  expect(matched.figures.eventsMatched).toBe(1);
  expect(matched.taskVariant).toEqual(input.taskVariant);
  expect(
    (
      await owner.request.patch(`${path}/${saved.id}`, {
        headers: { origin: appOrigin },
        data: {
          organizationId,
          changes: {
            taskVariant: { ...input.taskVariant, expectedRevision: expectedRevision + 1 },
          },
        },
      })
    ).status(),
  ).toBe(400);
  expect((await read()).taskVariant).toEqual(input.taskVariant);
});
