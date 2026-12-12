import { z } from "zod";

export const flagKey = z
  .string()
  .max(100)
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/);
export const FeatureFlag = { make: (key: string) => ({ key: flagKey.parse(key) }) };
export type FeatureFlag = ReturnType<typeof FeatureFlag.make>;
export type FlagSnapshot = Readonly<Record<string, boolean>>;

const id = z.string().min(1).max(200);
export const flagSearch = z.object({ flag: flagKey.optional(), organizationId: id.optional() });
const definition = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  defaultEnabled: z.boolean(),
};
export const flagParams = z.strictObject({ key: flagKey });
export const flagChange = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), ...definition }),
  z.strictObject({ action: z.literal("update"), ...definition }),
  z.strictObject({ action: z.enum(["archive", "restore", "delete"]) }),
  z.strictObject({
    action: z.literal("override"),
    organizationId: id,
    userId: id.nullable(),
    enabled: z.boolean().nullable(),
  }),
]);
export type FlagChange = z.infer<typeof flagChange>;
export const flagWrite = z.strictObject({
  expectedUserId: id,
  reason: z.string().trim().min(1).max(500),
  change: flagChange,
});
export type FlagWrite = z.infer<typeof flagWrite>;
