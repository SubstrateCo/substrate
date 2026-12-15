import {
  createInterface,
  interfaceDefinition,
  updateInterface,
} from "../../interfaces/definition.ts";
import { id, level, members, type ToolDefinition } from "./shared.ts";
import { z } from "zod";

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
  members,
});
export { detail as interfaceRecordDetail };

export const interfaceTools = {
  create_interface: {
    targets: [{ field: "sourceMessageId", access: "message" }],
    creates: { field: "entityId", type: "interface" },
    title: "Create interface",
    description:
      "Build a dashboard, board or form per the interfaces skill (components and optional scripts). Wait for pending writes to referenced records, including table rows. Pass sourceMessageId for work from a message. Validation errors save nothing. Link the result as @[interface:<entityId>]. Find existing views with search, type interface.",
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
