import { localToolCall } from "./tools/registry.ts";
import { turnContextSchema } from "./turn-context.ts";
import { z } from "zod";

/** Host-only tool capabilities; server calls receive only the strict turn identity. */
export const toolBindingSchema = turnContextSchema.extend({
  localTools: z.array(localToolCall.shape.tool).optional(),
  managedTools: z.boolean().optional(),
});
export type ToolBinding = z.infer<typeof toolBindingSchema>;
