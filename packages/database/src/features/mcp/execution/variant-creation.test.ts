import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { executionFixture } from "../../../testing/agent-work/execution";
import { setupDatabase } from "../../../testing/database/database";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { dealVariantScope, publishVariantCatalog } from "../../objects/variants/catalog";
import { expect, test } from "bun:test";

const f = setupDatabase();
const { fixture } = executionFixture(f);
const context = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

async function fields(objectKey: "task" | "deal", scopeId: string) {
  const required = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Region",
    type: "text",
  });
  const defaulted = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Queue",
    type: "text",
  });
  await provisionExtensionFields(context(), {
    objectKey,
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [required, defaulted],
  });
  const variantId = crypto.randomUUID();
  await publishVariantCatalog(context(), { objectKey, scopeId }, 0, {
    defaultVariantId: variantId,
    variants: [
      {
        id: variantId,
        name: "Standard",
        fields: [
          { fieldId: required.id, required: true },
          { fieldId: defaulted.id, defaultValue: "Default" },
        ],
      },
    ],
    lifecycles: [],
  });
  return {
    required,
    defaulted,
    variantId,
    extensions: {
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [required.id]: "North", [defaulted.id]: "Supplied" },
    },
  };
}

for (const explicit of [false, true]) {
  test(`task creation combines extensions with ${explicit ? "explicit" : "implicit default"} variants for every source`, async () => {
    const x = await fixture();
    const configured = await fields("task", x.project.entityId);
    const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
    const channel = await x.human.createConversation({ kind: "channel", name: "Requests" });
    const message = await x.human.sendMessage(channel.id, "Please follow up");
    const sources: WorkspaceApiRequest["input"][] = [
      {},
      { sourceMessageId: message.id, useSourceThreadAsDiscussion: true },
      { sourceRecordId: company.entityId },
    ];
    for (const source of sources) {
      const task = await x.createTask({
        title: "Follow up",
        ...source,
        extensions: configured.extensions,
        ...(explicit && {
          variant: { variantId: configured.variantId, expectedRevision: 1, expectedVersion: 0 },
        }),
      });
      expect(task.extensions).toEqual({
        schemaVersion: 1,
        version: 1,
        values: configured.extensions.set,
      });
      expect(
        (await x.call("get_record", { recordId: task.id, includeMetadata: true })).metadata
          ?.variants?.selection,
      ).toMatchObject({ variantId: configured.variantId, revision: 1, version: 1 });
      if ("sourceRecordId" in source)
        expect(
          (await x.call("list_tasks", { sourceRecordId: company.entityId })).items.map(
            ({ id }) => id,
          ),
        ).toContain(task.id);
      if ("sourceMessageId" in source) expect(task.source?.id).toBe(message.id);
    }
  });
}

test("deal creation combines implicit default requirements and extensions without applying defaults twice", async () => {
  const x = await fixture();
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
  const configured = await fields("deal", dealVariantScope.scopeId);
  const channel = await x.human.createConversation({ kind: "channel", name: "Sales" });
  const message = await x.human.sendMessage(channel.id, "New opportunity");
  const sources: WorkspaceApiRequest["input"][] = [{}, { sourceMessageId: message.id }];
  for (const source of sources) {
    const input = {
      requestId: crypto.randomUUID(),
      title: "Sale",
      stageId: stage!.id,
      companyEntityId: company.entityId,
      extensions: configured.extensions,
      ...source,
    };
    const deal = await x.call("create_crm_deal", input);
    expect(deal.extensions).toEqual({
      schemaVersion: 1,
      version: 1,
      values: configured.extensions.set,
    });
    expect(
      (await x.call("get_record", { recordId: deal.record.entityId, includeMetadata: true }))
        .metadata?.variants?.selection,
    ).toMatchObject({ variantId: configured.variantId, revision: 1, version: 1 });
    expect(await x.call("create_crm_deal", input)).toEqual(deal);
  }
});
