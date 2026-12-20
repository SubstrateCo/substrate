import {
  projectTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { rejected, result, tasks, type WorkspaceClient } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("project task configuration returns defaults, publishes atomically, and enforces access and revisions", async ({
  actors,
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, {
    action: "createProject",
    name: "Configured",
  });
  const path = `/api/v1/tasks/projects/${projectEntityId}/task-configuration`;
  const params = { organizationId: owner.organizationId };
  const read = (actor: WorkspaceClient) => actor.request.get(path, { params });
  const initialResponse = await read(owner);
  expect(initialResponse.status()).toBe(200);
  const initial = projectTaskConfiguration.parse(await initialResponse.json());
  expect(initial).toMatchObject({ revision: 0, canEdit: true, fields: [] });
  expect(initial.catalog.lifecycles[0]!.states).toHaveLength(5);
  expect(initial.catalog.lifecycles[0]!.transitions).toBeUndefined();
  await rejected(await read(member));
  await rejected(await read(actors.outsider));
  await rejected(await anonymous.get(path, { params }));

  const detail = await result<{ actors: { entityId: string; name: string }[] }>(
    await tasks.project(owner, projectEntityId),
  );
  const memberId = detail.actors.find((actor) => actor.name === member.name)!.entityId;
  await result(
    await tasks.write(owner, {
      action: "share",
      projectEntityId,
      actorEntityId: memberId,
      level: "view",
    }),
  );
  expect(projectTaskConfiguration.parse(await (await read(member)).json()).canEdit).toBe(false);
  const {
    canEdit: _,
    revision,
    extensionSchemaVersion: _extensionSchemaVersion,
    catalogRevision: _catalogRevision,
    ...configuration
  } = initial;
  const input = { ...configuration, expectedRevision: revision };
  input.layouts[0]!.name = "Team layout";
  const publish = (actor: WorkspaceClient, origin = appOrigin, data = input) =>
    actor.request.put(path, { params, headers: { origin }, data });
  await rejected(await publish(member));
  await rejected(await publish(actors.outsider));
  expect((await publish(owner, "https://untrusted.example.test")).status()).toBe(403);
  expect(
    (
      await owner.request.put(path, {
        params,
        headers: { origin: appOrigin },
        data: { ...input, expectedRevision: -1 },
      })
    ).status(),
  ).toBe(400);
  const publishedResponse = await publish(owner);
  expect(publishedResponse.status()).toBe(200);
  const published: ProjectTaskConfiguration = projectTaskConfiguration.parse(
    await publishedResponse.json(),
  );
  expect(published.revision).toBe(1);
  expect(published.layouts[0]!.name).toBe("Team layout");
  expect((await publish(owner)).status()).toBe(409);
  expect(projectTaskConfiguration.parse(await (await read(owner)).json())).toEqual(published);
  await result(
    await tasks.write(owner, { action: "revoke", projectEntityId, actorEntityId: memberId }),
  );
  await rejected(await read(member));
});

test("task configuration rejects malformed project IDs before repository access", async ({
  actors,
}) => {
  const response = await actors.owner.request.get(
    "/api/v1/tasks/projects/not-a-uuid/task-configuration",
    { params: { organizationId: actors.owner.organizationId } },
  );
  expect(response.status()).toBe(400);
});

test("first configuration save accepts UUID case without granting access to another member", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "UUID case" });
  const params = { organizationId: owner.organizationId };
  const path = (id: string) => `/api/v1/tasks/projects/${id}/task-configuration`;
  const initial = projectTaskConfiguration.parse(
    await (await owner.request.get(path(projectEntityId), { params })).json(),
  );
  const uppercasePath = path(projectEntityId.toUpperCase());
  const readUppercase = await owner.request.get(uppercasePath, { params });
  expect(readUppercase.status()).toBe(200);
  expect(await readUppercase.json()).toEqual(initial);
  const {
    canEdit: _canEdit,
    revision,
    catalogRevision: _catalogRevision,
    extensionSchemaVersion: _extensionSchemaVersion,
    ...configuration
  } = initial;
  const fieldId = crypto.randomUUID();
  configuration.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  configuration.catalog.variants[0]!.fields.push({ fieldId });
  const data = { ...configuration, expectedRevision: revision };
  const denied = await member.request.put(uppercasePath, {
    params,
    headers: { origin: appOrigin },
    data,
  });
  expect(denied.status()).toBe(404);
  const response = await owner.request.put(uppercasePath, {
    params,
    headers: { origin: appOrigin },
    data,
  });
  expect(response.status(), await response.text()).toBe(200);
  const saved = projectTaskConfiguration.parse(await response.json());
  expect(saved.fields).toEqual(configuration.fields);
  expect(await (await owner.request.get(path(projectEntityId), { params })).json()).toEqual(saved);
  const detail = await result<{ tasks: unknown[] }>(await tasks.project(owner, projectEntityId));
  expect(detail.tasks).toEqual([]);
});

test("HTTP task writes preserve variant and scalar extension inputs through native commands", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Fields" });
  const path = `/api/v1/tasks/projects/${projectEntityId}/task-configuration`;
  const params = { organizationId: owner.organizationId };
  const initial = projectTaskConfiguration.parse(
    await (await owner.request.get(path, { params })).json(),
  );
  const fieldId = crypto.randomUUID();
  const variant = initial.catalog.variants[0]!;
  variant.fields.push({ fieldId });
  const {
    canEdit: _,
    revision,
    extensionSchemaVersion: _extensionSchemaVersion,
    catalogRevision: _catalogRevision,
    ...configuration
  } = initial;
  const published = await owner.request.put(path, {
    params,
    headers: { origin: appOrigin },
    data: {
      ...configuration,
      fields: [{ id: fieldId, name: "Estimate", type: "number" }],
      expectedRevision: revision,
    },
  });
  expect(published.status(), await published.text()).toBe(200);
  const seed = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Schema probe",
  });
  type ConfiguredTask = {
    entityId: string;
    status: string;
    variants: {
      revision: number;
      selection: { variantId: string; stateId: string; version: number };
    };
    extensions: {
      schemaVersion: number;
      version: number;
      values: Record<string, string | number | boolean>;
    };
  };
  const readTasks = async () =>
    (await result<{ tasks: ConfiguredTask[] }>(await tasks.project(owner, projectEntityId))).tasks;
  const seedTask = (await readTasks()).find((task) => task.entityId === seed)!;
  const lifecycle = initial.catalog.lifecycles[0]!;
  const inProgress = lifecycle.states.find((state) => state.category === "in_progress")!;
  const taskEntityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Estimated",
    variant: {
      variantId: variant.id,
      stateId: inProgress.id,
      expectedRevision: seedTask.variants.revision,
      expectedVersion: 0,
    },
    extensions: {
      expectedSchemaVersion: seedTask.extensions.schemaVersion,
      expectedVersion: 0,
      set: { [fieldId]: 3 },
    },
  });
  const created = (await readTasks()).find((task) => task.entityId === taskEntityId)!;
  expect(created.status).toBe("in_progress");
  expect(created.variants.selection).toMatchObject({
    variantId: variant.id,
    stateId: inProgress.id,
  });
  expect(created.extensions.values[fieldId]).toBe(3);
  await result(
    await tasks.write(owner, {
      action: "updateTask",
      projectEntityId,
      taskEntityId,
      extensions: {
        expectedSchemaVersion: created.extensions.schemaVersion,
        expectedVersion: created.extensions.version,
        set: { [fieldId]: 5 },
      },
    }),
  );
  const updated = (await readTasks()).find((task) => task.entityId === taskEntityId)!;
  expect(updated.extensions.values[fieldId]).toBe(5);
  expect(updated.variants.selection.stateId).toBe(inProgress.id);
});
