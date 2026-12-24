import { organizationId } from "../workspace";
import { fieldAvailabilityObject } from "./fields";
import { z } from "zod";

export const fieldAvailabilityRequest = z
  .strictObject({
    organizationId,
    objectKey: fieldAvailabilityObject,
    projectEntityId: z.uuid().toLowerCase().optional(),
  })
  .refine(({ objectKey, projectEntityId }) => !projectEntityId || objectKey === "task");

export type FieldAvailabilityInput = Omit<
  z.output<typeof fieldAvailabilityRequest>,
  "organizationId"
>;

/** Catalog operations describe field support. Each record still requires its own access check. */
export interface FieldAvailability {
  objectKey: FieldAvailabilityInput["objectKey"];
  schemaVersion: number;
  fields: { id: string; operations: readonly ("read" | "write" | "filter" | "sort")[] }[];
}
