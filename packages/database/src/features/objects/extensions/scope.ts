import {
  activeExtensionSchema,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";

/** A workspace schema revision is shared; project-owned definitions are not. */
export function scopedExtensionSchema<T extends ExtensionSchema>(
  schema: T,
  projectEntityId?: string,
): T {
  const projectOwner =
    schema.objectKey === "task" && projectEntityId !== undefined
      ? `project-task:${projectEntityId}`
      : undefined;
  return {
    ...schema,
    fields: activeExtensionSchema(schema).fields.filter(
      ({ owner }) => !owner.startsWith("project-task:") || owner === projectOwner,
    ),
  };
}
