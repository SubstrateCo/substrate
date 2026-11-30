import { permissionLevels } from "../../access/levels.ts";
import {
  createInterface,
  interfaceDefinition,
  updateInterface,
} from "../../interfaces/definition.ts";
import { id, type ToolDefinition } from "./shared.ts";
import { z } from "zod";

const level = z.enum(permissionLevels);
const summary = z.object({
  entityId: id,
  name: z.string(),
  description: z.string(),
  version: z.number().int(),
  updatedAt: z.string(),
});
const detail = summary.extend({
  definition: interfaceDefinition,
  level,
  members: z.array(z.object({ actorEntityId: id, level })),
});
export { detail as interfaceRecordDetail };

export const interfaceTools = {
  create_interface: {
    targets: [{ field: "sourceMessageId", access: "message" }],
    creates: { field: "entityId", type: "interface" },
    title: "Create interface",
    description:
      "Build an interactive view over workspace data, such as a dashboard, board, tracker or form. The definition is a component spec plus optional scripts; follow the interfaces skill. The server checks the whole definition and lists every problem without saving. When built from a message, pass sourceMessageId to keep its source link. In your reply, mention the result as @[interface:<entityId>] using the returned entityId so people can open it. Find existing interfaces with search, type interface. Share one with share_record. Reuse requestId only to retry the same input.",
    readOnly: false,
    idempotent: true,
    input: createInterface,
    output: detail,
  },
  update_interface: {
    targets: [{ field: "interfaceId", access: "edit", type: "interface" }],
    title: "Update interface",
    description:
      "Publish a new version of an interface. Omitted fields stay unchanged; a supplied definition replaces the whole definition, so start from get_record detail.definition. Supply expectedVersion; a stale version fails without changes.",
    readOnly: false,
    idempotent: true,
    input: updateInterface,
    output: detail,
  },
} as const satisfies Record<string, ToolDefinition>;
