import {
  createInterface,
  interfaceDefinition,
  updateInterface,
} from "../../interfaces/definition.ts";
import { previewReport } from "../../interfaces/preview.ts";
import { compactRecordBatchResult, recordBatch, recordBatchReturning } from "./record-batch.ts";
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
    returning: recordBatchReturning,
    records: recordBatch(createItem).max(20).optional(),
  })
  .superRefine((input, ctx) => {
    const { returning: _, ...single } = input;
    singleOrBatch(createInterface, "records")(single, ctx);
  });
const updateInput = z
  .strictObject(updateInterface.shape)
  .partial()
  .extend({
    requestId: updateInterface.shape.requestId,
    returning: recordBatchReturning,
    updates: recordBatch(updateItem, "interfaceId").max(20).optional(),
  })
  .superRefine((input, ctx) => {
    const { returning: _, ...single } = input;
    singleOrBatch(updateInterface, "updates")(single, ctx);
  });
const writeResult = z.union([
  interfaceRecordDetail,
  compactRecordBatchResult(interfaceRecordDetail).safeExtend({
    versions: z.array(z.object({ recordId: id, version: summary.shape.version })).optional(),
  }),
]);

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
      "Find readable saved Interfaces by name or description, ordered by name then ID. Returns interfaceId, name, description and version. Follow nextCursor with the same query and limit; null ends the list. Open get_records with recordId = interfaceId for the definition before revising it. A saved Interface is a read-only view, rendered with each viewer's current source access.",
    readOnly: true,
    input: z.strictObject({ ...queryInput, ...pageInput }),
    output: page(summary),
  },
  create_interfaces: {
    targets: [
      { field: "sourceMessageId", access: "message" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
      { field: "records[].sourceMessageId", access: "message" },
      { field: "records[].definition.sources[].tableId", access: "view", type: "table" },
    ],
    creates: {
      field: "interfaceId",
      batchField: "records[].recordId",
      compactField: "recordIds[]",
      type: "interface",
    },
    shows: [
      { field: "definition.sources[].tableId", type: "table" },
      { field: "records[].detail.definition.sources[].tableId", type: "table" },
    ],
    title: "Create interface",
    description:
      "Save a private read-only Interface, or atomically create 1–20 with { requestId, records: [{ name, description?, definition, sourceMessageId? }] }. Do not mix records with single fields. Batch results are { records: [{ recordId, detail }] }; single forms return one detail. returning: 'ids' returns recordIds and versions, with records: []. Definitions have sources and exactly one of root or script. Use the Interfaces guide for nodes, graphics and bundled icons. For static content use sources: []. Declare readable table IDs and column IDs; scripts have no network, tools or writes. Keep live values out of saved source and static text. Pass sourceMessageId for provenance. Failed validation saves nothing. Mention a saved result as @[interface:<interfaceId>].",
    readOnly: false,
    idempotent: true,
    input: createInput,
    output: writeResult,
  },
  update_interfaces: {
    targets: [
      { field: "interfaceId", access: "edit", type: "interface" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
      { field: "updates[].interfaceId", access: "edit", type: "interface" },
      { field: "updates[].definition.sources[].tableId", access: "view", type: "table" },
    ],
    shows: [
      { field: "definition.sources[].tableId", type: "table" },
      { field: "records[].recordId", type: "interface" },
      { field: "recordIds[]", type: "interface" },
      { field: "records[].detail.definition.sources[].tableId", type: "table" },
    ],
    title: "Update interface",
    description:
      "Revise an Interface, or atomically update 1–20 with { requestId, updates: [{ interfaceId, expectedVersion, name?, description?, definition? }] }. Use each interfaceId once; do not mix updates with single fields. Batch results are { records: [{ recordId, detail }] }; single forms return one detail. returning: 'ids' returns recordIds and versions, with records: []. Supply expectedVersion from get_records or the last write. Omitted fields stay unchanged. A definition replaces the whole definition, including sources. Any stale version rejects the whole batch; reread and reconcile. This changes the design, never underlying records.",
    readOnly: false,
    idempotent: true,
    input: updateInput,
    output: writeResult,
  },
} as const satisfies Record<string, ToolDefinition>;
