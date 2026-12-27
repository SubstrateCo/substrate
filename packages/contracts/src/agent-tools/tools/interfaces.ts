import {
  createInterface,
  interfaceDefinition,
  updateInterface,
} from "../../interfaces/definition.ts";
import { previewReport } from "../../interfaces/preview.ts";
import { recordBatch } from "./record-batch.ts";
import { id, page, pageInput, queryInput, singleOrBatch, type ToolDefinition } from "./shared.ts";
import { z } from "zod";

const summary = z.object({
  interfaceId: id,
  name: z.string(),
  description: z.string(),
  version: z.number().int().positive(),
});

export const interfaceRecordDetail = summary.extend({ definition: interfaceDefinition });

const createItem = createInterface.omit({ requestId: true });
const updateItem = z
  .strictObject(updateInterface.shape)
  .omit({ requestId: true })
  .refine(
    (i) => i.name !== undefined || i.description !== undefined || i.definition !== undefined,
    "No changes supplied",
  );
const createInput = createInterface
  .partial()
  .extend({
    requestId: createInterface.shape.requestId,
    description: createInterface.shape.description.unwrap().optional(),
    records: recordBatch(createItem).max(20).optional(),
  })
  .superRefine(singleOrBatch(createInterface, "records"));
const updateInput = z
  .strictObject(updateInterface.shape)
  .partial()
  .extend({
    requestId: updateInterface.shape.requestId,
    updates: recordBatch(updateItem, "interfaceId").max(20).optional(),
  })
  .superRefine(singleOrBatch(updateInterface, "updates"));
const writeResult = interfaceRecordDetail.extend({
  records: z.array(interfaceRecordDetail).optional(),
});

export const interfaceShareReview = z.object({
  ready: z.boolean(),
  missing: z.array(
    z.object({
      tableId: id.nullable(),
      name: z.string().nullable(),
      optional: z.boolean(),
      canGrant: z.boolean(),
    }),
  ),
});

export const interfaceTools = {
  describe_interface_components: {
    title: "Describe interface components",
    description:
      "Look up props and composition by component name(s), or request design, visualization, icons or an empty query for the index.",
    readOnly: true,
    input: z.strictObject({ query: z.string().max(120).default("") }),
    output: z.object({
      guide: z.string().optional(),
      components: z
        .array(
          z.object({ name: z.string(), props: z.string(), children: z.string(), use: z.string() }),
        )
        .optional(),
    }),
  },
  preview_interface: {
    title: "Preview interface",
    description:
      "Check a draft definition or saved interfaceId without saving. Defaults to compact diagnostics. Request desktop or mobile for one screenshot on the home desktop.",
    readOnly: true,
    targets: [
      { field: "interfaceId", access: "view", type: "interface" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
    ],
    input: z
      .strictObject({
        definition: interfaceDefinition.optional(),
        interfaceId: id.optional(),
        viewport: z.enum(["check", "desktop", "mobile"]).default("check"),
        theme: z.enum(["light", "dark"]).default("dark"),
      })
      .refine(
        (i) => !!i.definition !== !!i.interfaceId,
        "Supply exactly one of definition or interfaceId.",
      ),
    output: previewReport,
  },
  list_interfaces: {
    title: "List interfaces",
    description:
      "Find readable saved Interfaces by name or description, ordered by name then ID. Returns interfaceId, name, description and version. Follow nextCursor with the same query and limit; null ends the list. Open get_record with recordId = interfaceId for the definition before revising it. A saved Interface is a read-only view, rendered with each viewer's current source access.",
    readOnly: true,
    input: z.strictObject({ ...queryInput, ...pageInput }),
    output: page(summary),
  },
  create_interface: {
    targets: [
      { field: "sourceMessageId", access: "message" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
      { field: "records[].sourceMessageId", access: "message" },
      { field: "records[].definition.sources[].tableId", access: "view", type: "table" },
    ],
    creates: { field: "interfaceId", type: "interface" },
    shows: [
      { field: "definition.sources[].tableId", type: "table" },
      { field: "records[].interfaceId", type: "interface" },
      { field: "records[].definition.sources[].tableId", type: "table" },
    ],
    title: "Create interface",
    description:
      "Save a private read-only Interface, or atomically create 1–20 with { requestId, records: [{ name, description?, definition, sourceMessageId? }] }. Do not mix records with single fields. Batch results add ordered records; top-level fields describe the first record. Definitions have sources and exactly one of root or script. Use the Interfaces guide for nodes, graphics and bundled icons. For static content use sources: []. Declare readable table IDs and column IDs; scripts have no network, tools or writes. Keep live values out of saved source and static text. Pass sourceMessageId for provenance. Failed validation saves nothing. Mention a saved result as @[interface:<interfaceId>].",
    readOnly: false,
    idempotent: true,
    input: createInput,
    output: writeResult,
  },
  update_interface: {
    targets: [
      { field: "interfaceId", access: "edit", type: "interface" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
      { field: "updates[].interfaceId", access: "edit", type: "interface" },
      { field: "updates[].definition.sources[].tableId", access: "view", type: "table" },
    ],
    shows: [
      { field: "definition.sources[].tableId", type: "table" },
      { field: "records[].interfaceId", type: "interface" },
      { field: "records[].definition.sources[].tableId", type: "table" },
    ],
    title: "Update interface",
    description:
      "Revise an Interface, or atomically update 1–20 with { requestId, updates: [{ interfaceId, expectedVersion, name?, description?, definition? }] }. Use each interfaceId once; do not mix updates with single fields. Batch results add ordered records; top-level fields describe the first record. Supply expectedVersion from get_record or the last write. Omitted fields stay unchanged. A definition replaces the whole definition, including sources. Any stale version rejects the whole batch; reread and reconcile. This changes the design, never underlying records.",
    readOnly: false,
    idempotent: true,
    input: updateInput,
    output: writeResult,
  },
} as const satisfies Record<string, ToolDefinition>;
