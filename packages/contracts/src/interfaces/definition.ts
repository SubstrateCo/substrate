import { shareLevels } from "../access/levels.ts";
import { organizationId, workspaceInput } from "../workspace.ts";
import { interfaceNode, type InterfaceNode } from "./nodes.ts";
import { z } from "zod";

const source = z.strictObject({
  key: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
    .refine((key) => !Object.hasOwn(Object.prototype, key)),
  tableId: z.uuid(),
  columns: z
    .array(z.uuid())
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length),
  optional: z.boolean().default(false),
});
export const interfaceDefinition = z
  .strictObject({
    sources: z.array(source).max(8).default([]),
    root: interfaceNode.optional(),
    script: z.string().trim().min(1).max(32000).optional(),
  })
  .refine((d) => !!d.root !== !!d.script, "Supply exactly one of root or script")
  .refine(
    (d) => new Set(d.sources.map((s) => s.key)).size === d.sources.length,
    "Duplicate source key",
  );
export type InterfaceDefinition = z.output<typeof interfaceDefinition>;
const name = z.string().trim().min(1).max(200);
const description = z.string().trim().max(1000);
export const createInterface = z.strictObject({
  requestId: z.uuid(),
  name,
  description: description.default(""),
  definition: interfaceDefinition,
  sourceMessageId: z.uuid().optional(),
});
export const updateInterface = z
  .strictObject({
    requestId: z.uuid(),
    interfaceId: z.uuid(),
    expectedVersion: z.number().int().positive(),
    name: name.optional(),
    description: description.optional(),
    definition: interfaceDefinition.optional(),
  })
  .refine(
    (i) => i.name !== undefined || i.description !== undefined || i.definition !== undefined,
    "No changes supplied",
  );
export type CreateInterface = z.output<typeof createInterface>;
export type UpdateInterface = z.output<typeof updateInterface>;
export type InterfaceSummary = {
  interfaceId: string;
  name: string;
  description: string;
  version: number;
};
export type InterfaceDetail = InterfaceSummary & {
  definition: InterfaceDefinition;
};
export type InterfaceSnapshot = InterfaceSummary & {
  canShare: boolean;
  root: InterfaceNode;
  unavailableSources: string[];
};
export const interfaceParams = z.object({ interfaceId: z.uuid() });
export const interfaceShareQuery = workspaceInput.extend({ actorEntityId: z.uuid() });
export const interfaceShareRequest = interfaceShareQuery
  .extend({
    interfaceId: z.uuid(),
    requestId: z.uuid(),
    level: z.enum(shareLevels("interface")).nullable(),
  })
  .strict();
export const interfaceCreateRequest = createInterface.extend({ organizationId });
export const interfaceUpdateRequest = updateInterface.safeExtend({ organizationId });
