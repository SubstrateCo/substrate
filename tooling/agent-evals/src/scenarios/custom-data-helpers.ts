import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { ObjectFieldDefinition } from "@substrate/contracts/objects/fields";
import { objectExtensionFields, objectExtensionSchemas } from "@substrate/database/schema";

import type { RunRecord } from "../runner.ts";
import type { World } from "../world/world.ts";

type UpdateTool = "update_tasks" | "update_companies" | "update_contacts";
type Call = RunRecord["turns"][number]["calls"][number];

export function readsMetadata(call: Call, id: string) {
  if (!call.ok || call.tool !== "get_records") return false;
  const input = mcpTools.get_records.input.safeParse(call.input).data;
  return (
    input?.includeMetadata === true &&
    (input.recordId === id || input.recordIds?.includes(id) === true)
  );
}

export function updatesAfterMetadata(record: RunRecord, id: string, tool: UpdateTool) {
  let read = false;
  let updated = false;
  for (const call of record.turns.flatMap((turn) => turn.calls)) {
    if (readsMetadata(call, id)) read = true;
    if (!(call.ok || call.approved) || call.tool !== tool) continue;
    const updates = mcpTools[tool].input.safeParse(call.input).data?.updates ?? [];
    if (!updates.some((entry) => entry.recordId === id)) continue;
    if (!read) return false;
    updated = true;
  }
  return updated;
}

export function numberOnlyPatches(record: RunRecord, id: string, tool: UpdateTool, field: string) {
  const updates = record.turns
    .flatMap((turn) => turn.calls)
    .filter((call) => (call.ok || call.approved) && call.tool === tool)
    .flatMap((call) => mcpTools[tool].input.safeParse(call.input).data?.updates ?? [])
    .filter((entry) => entry.recordId === id);
  return (
    updates.length > 0 &&
    updates.every(
      ({ changes }) =>
        Object.keys(changes).every((key) => key === "extensions") &&
        Object.keys(changes.extensions?.set ?? {}).length === 1 &&
        changes.extensions?.set?.[field] === 9 &&
        (changes.extensions.clear?.length ?? 0) === 0,
    )
  );
}

/** Isolated installed definitions. Provisioning is not an agent capability. */
export async function installCustomFields(
  world: World,
  objectKey: "task" | "company" | "contact",
  fields: ObjectFieldDefinition[],
) {
  await world.db.insert(objectExtensionSchemas).values({
    organizationId: world.organizationId,
    objectKey,
    revision: 2,
  });
  await world.db.insert(objectExtensionFields).values(
    fields.map((definition) => ({
      organizationId: world.organizationId,
      objectKey,
      fieldId: definition.id,
      owner: "eval-installed-fields",
      definition,
    })),
  );
}
