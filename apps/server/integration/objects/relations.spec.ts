import type { FieldManagement } from "@substrate/contracts/objects/availability";
import type {
  CreateRelationFieldInput,
  PatchRelationsInput,
  RelationValues,
} from "@substrate/contracts/objects/relations";
import { projectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { rejected, result, tasks, type WorkspaceClient } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const fields = "/api/v1/objects/relation-fields";
const relations = "/api/v1/objects/relations";
const headers = { origin: appOrigin };

async function actorId(actor: WorkspaceClient) {
  const current = await result<{ actorId: string }>(
    await actor.request.get("/api/v1/organizations/current", {
      params: { organizationId: actor.organizationId },
    }),
  );
  return current.actorId;
}

function projectRelations(owner: WorkspaceClient, entityId: string) {
  const scope = { organizationId: owner.organizationId, objectKey: "project" };
  const params = { ...scope, entityId };
  const read = (actor = owner) => actor.request.get(relations, { params });
  const create = (
    field: CreateRelationFieldInput["field"],
    expectedSchemaVersion: number,
    actor = owner,
  ) => actor.request.post(fields, { headers, data: { ...scope, field, expectedSchemaVersion } });
  const patch = (
    change: Omit<PatchRelationsInput, "objectKey" | "entityId">,
    actor = owner,
    origin = appOrigin,
  ) => actor.request.patch(relations, { headers: { origin }, data: { ...params, ...change } });
  return { read, create, patch };
}

test("People accepts one or many workspace humans without granting project access", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const [source, ownerId, memberId, foreignId] = await Promise.all([
    tasks.create(owner, { action: "createProject", name: "Private plan" }),
    actorId(owner),
    actorId(member),
    actorId(actors.outsider),
  ]);
  const { read, create, patch } = projectRelations(owner, source);
  const lead = { id: crypto.randomUUID(), name: "Lead", type: "actor" as const, multiple: false };
  const reviewers = { ...lead, id: crypto.randomUUID(), name: "Reviewers", multiple: true };
  await result(await create(lead, 0));
  expect((await create(reviewers, 0)).status()).toBe(409);
  const { schemaVersion } = await result<{ schemaVersion: number }>(await create(reviewers, 1));
  const version = { expectedSchemaVersion: schemaVersion, expectedVersion: 0 };
  for (const set of [
    { [lead.id]: [ownerId, memberId] },
    { [reviewers.id]: [ownerId, foreignId] },
    { [reviewers.id]: [memberId, memberId] },
    { [lead.id]: [source] },
  ])
    await rejected(
      await patch({
        ...version,
        expectedValues: Object.fromEntries(Object.keys(set).map((id) => [id, []])),
        set,
      }),
      [foreignId],
    );
  const set = { [lead.id]: [memberId], [reviewers.id]: [memberId, ownerId] };
  const saved = await result<{ version: number }>(
    await patch({ ...version, expectedValues: { [lead.id]: [], [reviewers.id]: [] }, set }),
  );
  expect(await result(await read())).toMatchObject({
    values: {
      [lead.id]: [{ entityId: memberId, entityType: "actor" }],
      [reviewers.id]: [{ entityId: memberId }, { entityId: ownerId }],
    },
  });
  await rejected(await read(member), [source, lead.id, ownerId]);
  const clear = {
    ...version,
    expectedVersion: saved.version,
    expectedValues: set,
    clear: [lead.id, reviewers.id],
  };
  await rejected(await patch(clear, member), [ownerId]);
  await result(await patch(clear));
  const cleared = await result<RelationValues>(await read());
  expect(cleared.version).toBe(saved.version + 1);
  expect(cleared.values).toEqual({});
});

test("task relation definitions require project ownership and stay in the owning project", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const params = { organizationId: owner.organizationId };
  const shared = { action: "createProject", audience: "workspace_edit" } as const;
  const source = await tasks.create(owner, { ...shared, name: "Source" });
  const destination = await tasks.create(member, { ...shared, name: "Destination" });
  const field = {
    id: crypto.randomUUID(),
    name: "Destination",
    type: "relation",
    target: "project",
    multiple: false,
  };
  const publish = async (id: string) => {
    const path = `/api/v1/tasks/projects/${id}/task-configuration`;
    const {
      revision: expectedRevision,
      canEdit: _canEdit,
      catalogRevision: _catalog,
      extensionSchemaVersion: _schema,
      lookupTargets: _targets,
      ...configuration
    } = projectTaskConfiguration.parse(await (await owner.request.get(path, { params })).json());
    configuration.catalog.variants[0]!.fields.push({ fieldId: field.id });
    return owner.request.put(path, {
      params,
      headers,
      data: { ...configuration, fields: [field], expectedRevision },
    });
  };
  await rejected(await publish(destination));
  const published = await publish(source);
  expect(published.status(), await published.text()).toBe(200);
  const { extensionSchemaVersion } = projectTaskConfiguration.parse(await published.json());
  const entityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId: source,
    title: "Transfer",
  });
  const key = { ...params, objectKey: "task", entityId };
  const write = (taskId: string, expectedVersion: number) =>
    member.request.patch(relations, {
      headers,
      data: {
        ...key,
        entityId: taskId,
        expectedVersion,
        expectedValues: { [field.id]: [] },
        expectedSchemaVersion: extensionSchemaVersion,
        set: { [field.id]: [destination] },
      },
    });
  const current = await result<RelationValues>(
    await member.request.get(relations, { params: key }),
  );
  expect(await result(await write(entityId, current.version))).toMatchObject({
    values: { [field.id]: [{ entityId: destination }] },
  });
  const other = await tasks.create(member, {
    action: "createTask",
    projectEntityId: destination,
    title: "Outside field scope",
  });
  const outside = await member.request.get(relations, { params: { ...key, entityId: other } });
  const record = await result<{ version: number }>(outside);
  expect(await outside.text()).not.toContain(field.id);
  await rejected(await write(other, record.version));
});

for (const multiple of [false, true])
  test(`${multiple ? "multiple relations" : "relation"}: lookups follow target access and clearing`, async ({
    actors,
    workspace,
  }) => {
    const [owner, member] = await workspace(actors.owner, actors.member);
    const source = await tasks.create(owner, {
      action: "createProject",
      name: "Roadmap",
      audience: "workspace_edit",
    });
    const privateProject = await tasks.create(owner, { action: "createProject", name: "Private" });
    const secret = await tasks.create(owner, {
      action: "createTask",
      projectEntityId: privateProject,
      title: "Confidential proposal",
    });
    const visible = await tasks.create(owner, {
      action: "createTask",
      projectEntityId: source,
      title: "Launch",
    });
    const { read, create, patch } = projectRelations(owner, source);
    const field = {
      id: crypto.randomUUID(),
      name: "Work",
      type: "record",
      targetObjectKey: "task",
      multiple,
    } as const;
    const lookup = {
      id: crypto.randomUUID(),
      name: "Task titles",
      type: "lookup",
      referenceFieldId: field.id,
      targetFieldId: "title",
    } as const;
    await rejected(await create(field, 0, member));
    await rejected(await create(lookup, 0));
    await result(await create(field, 0));
    const catalog = await result<FieldManagement>(
      await owner.request.get("/api/v1/objects/field-management", {
        params: { organizationId: owner.organizationId, objectKey: "project" },
      }),
    );
    const options = catalog.lookupTargets?.find((item) => item.referenceFieldId === field.id);
    const eligible = options?.fields.map(({ id }) => id);
    expect(eligible).toContain("title");
    expect(eligible).not.toContain("projectEntityId");
    await rejected(await create({ ...lookup, targetFieldId: "projectEntityId" }, 1));
    const { schemaVersion } = await result<{ schemaVersion: number }>(await create(lookup, 1));
    const version = {
      expectedSchemaVersion: schemaVersion,
      expectedVersion: 0,
      expectedValues: { [field.id]: [] },
    };
    const write = (ids: string[]) => ({ ...version, set: { [field.id]: ids } });
    const ids = multiple ? [secret, visible] : [secret];
    await rejected(await read(actors.outsider), [source, field.name]);
    await rejected(await patch(write(ids), owner, "https://untrusted.invalid"));
    await rejected(await patch(write(ids), member), [secret, "Confidential proposal"]);
    await rejected(await patch(write([source])));
    await rejected(await patch(write(multiple ? [secret, secret] : [secret, visible])));
    await rejected(
      await patch({
        ...version,
        expectedValues: { [lookup.id]: [] },
        set: { [lookup.id]: [visible] },
      }),
    );
    const saved = await result<RelationValues>(await patch(write(ids)));
    expect(saved.values[field.id]).toMatchObject(ids.map((entityId) => ({ entityId })));
    expect(saved.values[lookup.id]).toEqual({
      type: "lookup",
      values: multiple ? ["Confidential proposal", "Launch"] : ["Confidential proposal"],
    });
    expect((await patch(write([visible]))).status()).toBe(409);
    const restricted = await read(member);
    for (const hidden of [secret, "Confidential proposal", privateProject])
      expect(await restricted.text()).not.toContain(hidden);
    const { values } = await result<RelationValues>(restricted);
    if (multiple) {
      expect(values[field.id]).toMatchObject([{ entityId: visible }]);
      expect(values[lookup.id]).toEqual({ type: "lookup", values: ["Launch"] });
    } else expect(values[field.id]).toBeUndefined();
    const current = {
      ...version,
      expectedVersion: saved.version,
      expectedValues: { [field.id]: multiple ? [visible] : [] },
    };
    for (const change of [{ clear: [field.id] }, { set: { [field.id]: [visible] } }])
      await rejected(await patch({ ...current, ...change }, member), [
        secret,
        "Confidential proposal",
      ]);
    expect(await result(await read())).toEqual(saved);
    await result(
      await tasks.write(owner, {
        action: "updateTask",
        projectEntityId: privateProject,
        taskEntityId: secret,
        title: "Revised",
      }),
    );
    expect(await result(await read())).toMatchObject({
      values: {
        [lookup.id]: { type: "lookup", values: multiple ? ["Revised", "Launch"] : ["Revised"] },
      },
    });
    await rejected(
      await patch({ ...current, expectedValues: { [lookup.id]: [] }, clear: [lookup.id] }),
    );
    expect((await patch({ ...current, clear: [field.id] })).status()).toBe(409);
    await result(
      await patch({ ...current, expectedValues: { [field.id]: ids }, clear: [field.id] }),
    );
    const cleared = await result<RelationValues>(await read());
    expect(cleared.values[field.id]).toBeUndefined();
    expect(cleared.values[lookup.id]).toEqual({ type: "lookup", values: [] });
  });
