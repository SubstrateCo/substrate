import type { ObjectFieldDefinition } from "@substrate/contracts/objects/fields";
import { objectExtensionFields, objectExtensionSchemas } from "@substrate/database/schema";

import type { World } from "../world/world.ts";

/** Isolated installed definitions. Provisioning is not an agent capability. */
export async function installCustomFields(
  world: World,
  objectKey: "task" | "company" | "contact",
  fields: ObjectFieldDefinition[],
) {
  await world.db.insert(objectExtensionSchemas).values({
    organizationId: world.organizationId,
    objectKey,
    revision: 2,
  });
  await world.db.insert(objectExtensionFields).values(
    fields.map((definition) => ({
      organizationId: world.organizationId,
      objectKey,
      fieldId: definition.id,
      owner: "eval-installed-fields",
      definition,
    })),
  );
}
