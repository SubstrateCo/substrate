import type { FieldAvailability, FieldManagement } from "@substrate/contracts/objects/availability";
import { projectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { rejected, result, tasks, type WorkspaceClient } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const path = "/api/v1/objects/field-management";

test("only a workspace admin can retire and restore supported fields at the current revision", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const params = { organizationId: owner.organizationId, objectKey: "task" };
  const read = () => owner.request.get(path, { params }).then(result<FieldManagement>);
  const available = async () => {
    const data = await result<FieldAvailability>(
      await member.request.get("/api/v1/objects/field-availability", { params }),
    );
    return data.fields.map(({ id }) => id);
  };
  const write = (actor: WorkspaceClient, data: typeof retire, origin = appOrigin) =>
    actor.request.post(path, { headers: { origin }, data: { ...params, ...data } });
  expect((await request.get(path, { params })).status()).toBe(401);
  const before = await read();
  expect(before.fields.map(({ id }) => id).sort()).toEqual(["description", "dueDate", "priority"]);
  const retire = {
    fieldId: "priority",
    action: "retire",
    expectedSchemaVersion: before.schemaVersion,
  };
  await rejected(await write(owner, retire, "https://untrusted.invalid"));
  await rejected(await write(member, retire));
  await rejected(await write(actors.outsider, retire));
  for (const invalid of [
    { action: "delete" },
    { fieldId: "title" },
    { fieldId: "status" },
    { fieldId: "toString" },
    { fieldId: crypto.randomUUID() },
    { expectedSchemaVersion: -1 },
    { owner: "workspace" },
    { actorEntityId: crypto.randomUUID() },
    { objectKey: "company", projectEntityId: crypto.randomUUID() },
  ])
    expect((await write(owner, { ...retire, ...invalid })).status()).toBe(400);
  expect(await available()).toContain("priority");
  const revision = before.schemaVersion + 1;
  expect(await result(await write(owner, retire))).toEqual({
    objectKey: "task",
    fieldId: "priority",
    retired: true,
    schemaVersion: revision,
  });
  expect(await available()).not.toContain("priority");
  const hidden = await read();
  expect(hidden.schemaVersion).toBe(revision);
  expect(hidden.fields.find(({ id }) => id === "priority")).toMatchObject({
    retired: true,
    kind: "native",
  });
  for (const actor of [member, actors.outsider])
    await rejected(await actor.request.get(path, { params }), [
      "priority",
      "retired",
      "schemaVersion",
    ]);
  const restore = { ...retire, action: "restore" };
  expect((await write(owner, restore)).status()).toBe(409);
  await rejected(await write(member, { ...restore, expectedSchemaVersion: revision }));
  expect(await result(await write(owner, { ...restore, expectedSchemaVersion: revision }))).toEqual(
    {
      objectKey: "task",
      fieldId: "priority",
      retired: false,
      schemaVersion: revision + 1,
    },
  );
  expect(await available()).toContain("priority");
  expect(await read()).toEqual({ ...before, schemaVersion: revision + 1 });
});

for (const audience of ["private", "workspace_edit"] as const)
  test(`${audience} project management needs both workspace admin and project owner access`, async ({
    actors,
    workspace,
  }) => {
    const [owner, member] = await workspace(actors.owner, actors.member);
    const projectEntityId = await tasks.create(member, {
      action: "createProject",
      name: "Shared",
      audience,
    });
    if (audience === "workspace_edit")
      await tasks.create(owner, { action: "createTask", projectEntityId, title: "Admin can edit" });
    const params = { organizationId: owner.organizationId, objectKey: "task", projectEntityId };
    for (const actor of [owner, member]) {
      const read = await actor.request.get(path, { params });
      const write = await actor.request.post(path, {
        headers: { origin: appOrigin },
        data: {
          ...params,
          fieldId: crypto.randomUUID(),
          action: "retire",
          expectedSchemaVersion: 0,
        },
      });
      for (const response of [read, write]) {
        expect(response.status()).toBe(404);
        await rejected(response, [projectEntityId, "schemaVersion", "retired"]);
      }
    }
  });

test("project fields stay scoped through workflow conflicts, retirement and restore", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Private" });
  const configurationPath = `/api/v1/tasks/projects/${projectEntityId}/task-configuration`;
  const params = { organizationId: owner.organizationId };
  const headers = { origin: appOrigin };
  const initial = projectTaskConfiguration.parse(
    await (await owner.request.get(configurationPath, { params })).json(),
  );
  const {
    canEdit: _canEdit,
    revision,
    catalogRevision: _catalog,
    extensionSchemaVersion: _version,
    ...configuration
  } = initial;
  const fieldId = crypto.randomUUID();
  const required = crypto.randomUUID();
  configuration.fields.push(
    { id: fieldId, name: "Private estimate", type: "number" },
    { id: required, name: "Reason", type: "text" },
  );
  configuration.catalog.variants[0]!.fields.push({ fieldId }, { fieldId: required });
  configuration.catalog.lifecycles[0]!.states.push({
    id: crypto.randomUUID(),
    name: "Review",
    category: "in_progress",
    requiredFieldIds: [required],
  });
  const published = await owner.request.put(configurationPath, {
    params,
    headers,
    data: { ...configuration, expectedRevision: revision },
  });
  expect(published.status(), await published.text()).toBe(200);
  const saved = projectTaskConfiguration.parse(await published.json());
  const global = { ...params, objectKey: "task" };
  const scoped = { ...global, projectEntityId: projectEntityId.toUpperCase() };
  const read = () => owner.request.get(path, { params: scoped }).then(result<FieldManagement>);
  const catalog = await read();
  expect(catalog.schemaVersion).toBe(saved.extensionSchemaVersion);
  expect(catalog.fields.map(({ id }) => id).sort()).toEqual([fieldId, required].sort());
  const retire = {
    ...scoped,
    action: "retire",
    fieldId,
    expectedSchemaVersion: catalog.schemaVersion,
  };
  const write = (data: Omit<typeof retire, "projectEntityId"> & { projectEntityId?: string }) =>
    owner.request.post(path, { headers, data });
  expect((await write({ ...retire, fieldId: required })).status()).toBe(409);
  expect(await read()).toEqual(catalog);
  expect((await write({ ...retire, projectEntityId: undefined })).status()).toBe(400);
  await result(await write(retire));
  const hidden = await read();
  expect(hidden.fields.find(({ id }) => id === fieldId)).toEqual({
    id: fieldId,
    label: "Private estimate",
    kind: "extension",
    retired: true,
  });
  await rejected(await member.request.get(path, { params: scoped }), [
    fieldId,
    "Private estimate",
    "retired",
  ]);
  const workspaceFields = await result<FieldManagement>(
    await owner.request.get(path, { params: global }),
  );
  expect(workspaceFields.fields.map(({ id }) => id)).not.toContain(fieldId);
  // A real retired field and project from another organization must look unknown.
  const foreign = actors.outsider;
  const localId = await tasks.create(foreign, { action: "createProject", name: "Local" });
  const local = {
    organizationId: foreign.organizationId,
    objectKey: "task",
    projectEntityId: localId,
  };
  const localCatalog = await result<FieldManagement>(
    await foreign.request.get(path, { params: local }),
  );
  const privateValues = [projectEntityId, fieldId, "Private estimate", "schemaVersion", "retired"];
  const foreignScope = { ...local, projectEntityId };
  const denied = await foreign.request.get(path, { params: foreignScope });
  expect(denied.status()).toBe(404);
  await rejected(denied, privateValues);
  const restore = (scope: typeof local, id: string) =>
    foreign.request.post(path, {
      headers,
      data: {
        ...scope,
        fieldId: id,
        action: "restore",
        expectedSchemaVersion: localCatalog.schemaVersion,
      },
    });
  const wrongProject = await restore(foreignScope, fieldId);
  expect(wrongProject.status()).toBe(404);
  await rejected(wrongProject, privateValues);
  const wrongField = await restore(local, fieldId);
  expect(wrongField.status()).toBe(400);
  await rejected(wrongField, privateValues);
  expect(await wrongField.json()).toEqual(await (await restore(local, crypto.randomUUID())).json());
  await result(
    await write({ ...retire, action: "restore", expectedSchemaVersion: hidden.schemaVersion }),
  );
  expect(await read()).toEqual({ ...catalog, schemaVersion: catalog.schemaVersion + 2 });
});
