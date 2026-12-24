import {
  activeExtensionSchema,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";

/** A workspace schema revision is shared; project-owned definitions are not. */
export function scopedExtensionSchema<T extends ExtensionSchema>(
  schema: T,
  projectEntityId?: string,
): T {
  return {
    ...schema,
    fields: activeExtensionSchema(schema).fields.filter(
      ({ owner }) =>
        !owner.startsWith("project-task:") ||
        (schema.objectKey === "task" &&
          projectEntityId !== undefined &&
          owner === `project-task:${projectEntityId}`),
    ),
  };
}
