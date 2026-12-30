import { inputOwnership } from "../owned-input";
import { organizationId } from "../workspace";
import { changeObjectFieldAvailabilityInput, fieldAvailabilityObject } from "./fields";
import type { LookupTargets } from "./relations";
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
  /** Readable scalar fields that can supply a lookup value. */
  lookupFields?: { id: string; label: string }[];
}

export const fieldManagementMutation = changeObjectFieldAvailabilityInput.safeExtend({
  organizationId,
});

const fieldChange = inputOwnership(changeObjectFieldAvailabilityInput);
export const fieldManagementRequest = fieldManagementMutation.transform(
  ({ organizationId, ...input }) => ({ organizationId, change: fieldChange.own(input) }),
);
export const readFieldChange = fieldChange.read;
export type FieldChangeInput = Parameters<typeof readFieldChange>[0];

/** Supported targets in this exact scope. Live dependencies can still block retirement. */
export interface FieldManagement {
  objectKey: FieldAvailabilityInput["objectKey"];
  schemaVersion: number;
  lookupTargets?: LookupTargets;
  fields: { id: string; label: string; kind: "native" | "extension"; retired: boolean }[];
}

export interface FieldManagementResult {
  objectKey: FieldAvailabilityInput["objectKey"];
  fieldId: string;
  retired: boolean;
  schemaVersion: number;
}
