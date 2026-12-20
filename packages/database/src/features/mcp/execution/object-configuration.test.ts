import { approvalPendingResult } from "@substrate/contracts/external-assistants";
import {
  projectTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { organizationApps } from "../../../core/apps/schema";
import { member } from "../../../core/organizations/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { executeExternalTool } from "../../external-assistants/execution/execution";
import { externalAssistant } from "../../external-assistants/inbox/test-support";
import { dealVariantScope } from "../../objects/variants/catalog";
import { objectVariantCatalogs } from "../../objects/variants/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

function publication(configuration: ProjectTaskConfiguration) {
  const {
    revision,
    canEdit: _canEdit,
    catalogRevision: _catalogRevision,
    extensionSchemaVersion: _extensionSchemaVersion,
    ...value
  } = structuredClone(configuration);
  return { ...value, expectedRevision: revision };
}

function addBug(configuration: ReturnType<typeof publication>) {
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const opened = crypto.randomUUID();
  const resolved = crypto.randomUUID();
  configuration.catalog.variants.push({
    id: variantId,
    name: "Bug",
    fields: [],
    lifecycleId,
  });
  configuration.catalog.lifecycles.push({
    id: lifecycleId,
    name: "Bug workflow",
    initialStateId: opened,
    states: [
      { id: opened, name: "Reported", category: "not_started" },
      { id: resolved, name: "Resolved", category: "completed" },
    ],
    transitions: [{ from: opened, to: resolved }],
  });
  configuration.layoutByVariant[variantId] = configuration.layouts[0]!.id;
  return { variantId, opened, resolved };
}

async function fixture(kind: "interactive" | "unattended" = "unattended") {
  const x = await mcpFixture(f);
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Configured work" });
  const scope = { objectKey: "task" as const, scopeId: project.entityId };
  const turn = dmTurn(x.dm.id, kind);
  const read = async () =>
    projectTaskConfiguration.parse(
      (await x.call("read_object_configuration", scope, turn)).configuration,
    );
  const publish = (configuration: ReturnType<typeof publication>) => ({
    ...scope,
    requestId: crypto.randomUUID(),
    configuration,
  });
  const configuration = publication(await read());
  const bug = addBug(configuration);
  const input = publish(configuration);
  const result = await x.call("publish_object_configuration", input, turn);
  return { ...x, repos, project, scope, turn, read, publish, bug, input, result };
}

test("MCP safely creates a task type and workflow directly, and replay does not publish twice", async () => {
  const x = await fixture();
  const current = await x.read();
  expect(current.revision).toBeGreaterThan(0);
  expect(current.catalog.variants.find((item) => item.id === x.bug.variantId)?.name).toBe("Bug");
  expect(await x.call("publish_object_configuration", x.input, x.turn)).toEqual(x.result);
  expect((await x.read()).revision).toBe(current.revision);
  const task = await x.call(
    "create_task",
    {
      requestId: crypto.randomUUID(),
      projectId: x.project.entityId,
      title: "Fix export",
      variant: {
        variantId: x.bug.variantId,
        expectedRevision: current.catalogRevision,
        expectedVersion: 0,
      },
    },
    x.turn,
  );
  const saved = await x.repos.tasks.get(task.id);
  expect(saved.status).toBe("not_started");
  await x.call(
    "update_task",
    {
      requestId: crypto.randomUUID(),
      taskId: task.id,
      changes: {
        variant: {
          stateId: x.bug.resolved,
          expectedRevision: current.catalogRevision,
          expectedVersion: 1,
        },
      },
    },
    x.turn,
  );
  expect((await x.repos.tasks.get(task.id)).status).toBe("completed");
  expect(
    await rejection(
      x.call(
        "publish_object_configuration",
        {
          ...x.input,
          configuration: {
            ...x.input.configuration,
            positions: { [x.bug.opened]: { x: 1, y: 2 } },
          },
        },
        x.turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("declined destructive configuration does not mutate and cannot be proposed again unchanged", async () => {
  const x = await fixture("interactive");
  const owner = await ownerAgentWork(f.db, x.owner);
  const before = await x.read();
  const retire = publication(before);
  retire.catalog.variants.find((item) => item.id === x.bug.variantId)!.retired = true;
  const deniedInput = x.publish(retire);
  const denied = await x.pending("publish_object_configuration", deniedInput, x.turn);
  expect(await x.pending("publish_object_configuration", deniedInput, x.turn)).toBe(denied);
  expect((await x.read()).revision).toBe(before.revision);
  await owner.declineProposal(denied);
  expect(await x.read()).toEqual(before);
  expect(
    await rejection(x.pending("publish_object_configuration", x.publish(retire), x.turn)),
  ).toBeInstanceOf(ValidationError);
  expect(await x.read()).toEqual(before);
});

test("destructive configuration waits for exact approval and executes once after verified consent", async () => {
  const x = await fixture("interactive");
  const owner = await ownerAgentWork(f.db, x.owner);
  const before = await x.read();
  const retire = publication(before);
  retire.catalog.variants.find((item) => item.id === x.bug.variantId)!.retired = true;
  const input = x.publish(retire);
  // Even a verified owner instruction cannot set a client approval flag.
  expect(
    await rejection(x.call("publish_object_configuration", { ...input, approved: true }, x.turn)),
  ).toBeInstanceOf(Error);
  const pending = await x.pending("publish_object_configuration", input, x.turn);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("executed");
  const after = await x.read();
  expect(after.revision).toBeGreaterThan(before.revision);
  expect(after.catalog.variants.find((item) => item.id === x.bug.variantId)?.retired).toBe(true);
  expect(await rejection(owner.approveProposal(pending))).toBeInstanceOf(ConflictError);
  expect((await x.read()).revision).toBe(after.revision);
});

test("configuration proposals bind the revision and replay requires current scope access", async () => {
  const x = await fixture();
  const owner = await ownerAgentWork(f.db, x.owner);
  const before = await x.read();
  const retire = publication(before);
  retire.catalog.variants.find((item) => item.id === x.bug.variantId)!.retired = true;
  const pending = await x.pending("publish_object_configuration", x.publish(retire), x.turn);
  const rename = publication(before);
  rename.catalog.variants.find((item) => item.id === x.bug.variantId)!.name = "Defect";
  await x.call("publish_object_configuration", x.publish(rename), x.turn);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(
    (await x.read()).catalog.variants.find((item) => item.id === x.bug.variantId)?.retired,
  ).not.toBe(true);
  await x.repos.permissions.grant({
    entityId: x.project.entityId,
    actorEntityId: f.bob,
    level: "owner",
  });
  await f.forActor(f.bob).permissions.revoke({
    entityId: x.project.entityId,
    actorEntityId: f.alice,
  });
  expect(await rejection(x.call("publish_object_configuration", x.input, x.turn))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("external assistants cannot bypass destructive configuration approval and safe retries stay idempotent", async () => {
  const assistant = await externalAssistant(f);
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "External configuration" });
  const scope = { objectKey: "task" as const, scopeId: project.entityId };
  const configuration = publication(await repos.projects.taskConfiguration(project.entityId));
  const bug = addBug(configuration);
  const call = async (input: Parameters<typeof executeExternalTool>[2]["input"]) =>
    (
      await executeExternalTool(
        f.db,
        assistant.identity,
        { name: "publish_object_configuration", input },
        { serverUrl: "https://api.example.test" },
      )
    ).result;
  const input = { ...scope, requestId: crypto.randomUUID(), configuration };
  const result = await call(input);
  expect(await call(input)).toEqual(result);
  const before = await repos.projects.taskConfiguration(project.entityId);
  const retire = publication(before);
  retire.catalog.variants.find((item) => item.id === bug.variantId)!.retired = true;
  const destructive = { ...scope, requestId: crypto.randomUUID(), configuration: retire };
  const pending = approvalPendingResult.parse(await call(destructive));
  expect(pending.status).toBe("approval_pending");
  expect(await call(destructive)).toEqual(pending);
  expect((await repos.projects.taskConfiguration(project.entityId)).revision).toBe(before.revision);
  const owner = await ownerAgentWork(f.db, { userId: "alice", organizationId: f.orgA });
  expect((await owner.approveProposal(pending.requestId)).result.outcome.status).toBe("executed");
  const after = await repos.projects.taskConfiguration(project.entityId);
  expect(after.catalog.variants.find((item) => item.id === bug.variantId)?.retired).toBe(true);
  expect(await call(destructive)).toEqual(pending);
  expect((await repos.projects.taskConfiguration(project.entityId)).revision).toBe(after.revision);
});

test("target-less deal configuration rechecks admin authority on completed replay, pending replay, and approval", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id, "unattended");
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  const input = {
    ...dealVariantScope,
    requestId: crypto.randomUUID(),
    configuration: {
      expectedRevision: 0,
      catalog: {
        defaultVariantId: firstId,
        variants: [
          { id: firstId, name: "Standard", fields: [] },
          { id: secondId, name: "Renewal", fields: [] },
        ],
        lifecycles: [],
      },
    },
  };
  const result = await x.call("publish_object_configuration", input, turn);
  expect(await x.call("publish_object_configuration", input, turn)).toEqual(result);
  const retire = structuredClone(input);
  retire.requestId = crypto.randomUUID();
  retire.configuration.expectedRevision = result.configuration.revision;
  const destructive = {
    ...retire,
    configuration: {
      ...retire.configuration,
      catalog: {
        ...retire.configuration.catalog,
        variants: retire.configuration.catalog.variants.map((variant) =>
          variant.id === secondId ? { ...variant, retired: true } : variant,
        ),
      },
    },
  };
  const pending = await x.pending("publish_object_configuration", destructive, turn);
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  for (const value of [input, destructive])
    expect(await rejection(x.call("publish_object_configuration", value, turn))).toBeInstanceOf(
      AccessDeniedError,
    );
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(
    (
      await x.call("read_object_configuration", dealVariantScope, turn)
    ).configuration.catalog.variants.find((variant) => variant.id === secondId)?.retired,
  ).not.toBe(true);
});

test("an incompatible existing workflow migration fails before an approval proposal is stored", async () => {
  const x = await fixture();
  const before = await x.read();
  const incompatible = publication(before);
  incompatible.catalog.lifecycles
    .find((item) => item.initialStateId === x.bug.opened)!
    .states.find((state) => state.id === x.bug.opened)!.category = "in_progress";
  const input = x.publish(incompatible);
  expect(await rejection(x.call("publish_object_configuration", input, x.turn))).toBeInstanceOf(
    ValidationError,
  );
  const assistant = await externalAssistant(f);
  expect(
    await rejection(
      executeExternalTool(
        f.db,
        assistant.identity,
        { name: "publish_object_configuration", input },
        { serverUrl: "https://api.example.test" },
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select({ id: agentRequests.id }).from(agentRequests)).toEqual([]);
  expect(await x.read()).toEqual(before);
});

test("unconfigured Deal and table scopes return validated empty catalogs without creating catalogs", async () => {
  const x = await mcpFixture(f);
  const assistant = await externalAssistant(f);
  const turn = dmTurn(x.dm.id, "unattended");
  await f.db
    .insert(organizationApps)
    .values({
      organizationId: f.orgA,
      appId: "tables",
      enabled: true,
    })
    .onConflictDoNothing();
  const table = await x.call(
    "create_table",
    {
      requestId: crypto.randomUUID(),
      name: "Empty tracker",
      columns: [],
    },
    turn,
  );
  for (const scope of [
    dealVariantScope,
    { objectKey: "table_row" as const, scopeId: table.entityId },
  ]) {
    const read = await x.call("read_object_configuration", scope, turn);
    expect(read).toEqual({
      ...scope,
      configuration: { revision: 0, catalog: { variants: [], lifecycles: [] } },
    });
    const external = await executeExternalTool(
      f.db,
      assistant.identity,
      { name: "read_object_configuration", input: scope },
      { serverUrl: "https://api.example.test" },
    );
    expect(external.result).toEqual(read);
  }
  expect(await f.db.select().from(objectVariantCatalogs)).toEqual([]);
});
