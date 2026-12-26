import {
  createInterface,
  interfaceDefinition,
  updateInterface,
} from "../../interfaces/definition.ts";
import { previewReport } from "../../interfaces/preview.ts";
import { id, page, queryInput, type ToolDefinition } from "./shared.ts";
import { z } from "zod";

const summary = z.object({
  interfaceId: id,
  name: z.string(),
  description: z.string(),
  version: z.number().int().positive(),
});

export const interfaceRecordDetail = summary.extend({ definition: interfaceDefinition });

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
      "Find readable saved Interfaces by name or description. Returns interfaceId, name, description and version. Open get_record with recordId = interfaceId for the definition before revising it. A saved Interface is a read-only view, rendered with each viewer's current source access.",
    readOnly: true,
    input: z.strictObject(queryInput),
    output: page(summary),
  },
  create_interface: {
    targets: [
      { field: "sourceMessageId", access: "message" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
    ],
    creates: { field: "interfaceId", type: "interface" },
    shows: [{ field: "definition.sources[].tableId", type: "table" }],
    title: "Create interface",
    description:
      "Save a private read-only Interface from a definition with sources and exactly one of root or script. Use the Interfaces guide for nodes, graphics and bundled icons. For static content use sources: []. Declare readable source table IDs and column IDs; scripts return a node from the supplied data, with no network, tools or writes. Keep live values out of shared source and static text. Pass sourceMessageId when creating from a message. Failed validation saves nothing. The result carries interfaceId and version for later edits; mention it as @[interface:<interfaceId>].",
    readOnly: false,
    idempotent: true,
    input: createInterface,
    output: interfaceRecordDetail,
  },
  update_interface: {
    targets: [
      { field: "interfaceId", access: "edit", type: "interface" },
      { field: "definition.sources[].tableId", access: "view", type: "table" },
    ],
    shows: [{ field: "definition.sources[].tableId", type: "table" }],
    title: "Update interface",
    description:
      "Revise a saved read-only Interface with expectedVersion from get_record detail or the last write. Omitted fields stay unchanged. A supplied definition replaces the whole definition, including sources, so preserve unchanged nodes and source declarations. A stale version fails without changes; reread and reconcile before retrying. This changes the design, never its underlying records.",
    readOnly: false,
    idempotent: true,
    input: updateInterface,
    output: interfaceRecordDetail,
  },
} as const satisfies Record<string, ToolDefinition>;
