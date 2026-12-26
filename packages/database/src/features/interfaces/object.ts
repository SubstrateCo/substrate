import { createInterface } from "@substrate/contracts/interfaces";

import { entities } from "../../core/entities/schema";
import { defineObject, fieldCodec } from "../../core/objects";
import { interfaces } from "./schema";
import { z } from "zod";

/** Publication metadata is discoverable; source code and definition content are not scalar fields. */
export function interfaceObject(organizationId: string) {
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "interface" },
    revision: 1,
    fields: {
      name: {
        owner: "interfaces",
        label: "Name",
        type: "text",
        cardinality: "one",
        operations: ["read"],
        protected: true,
        codec: fieldCodec((value) => createInterface.shape.name.parse(value)),
        binding: {
          key: "title",
          partition: "header",
          events: "changed",
          select: entities.title,
          read: (record) => record.name,
        },
      },
      description: {
        owner: "interfaces",
        label: "Description",
        type: "text",
        cardinality: "one",
        operations: ["read"],
        protected: true,
        codec: fieldCodec((value) => createInterface.shape.description.parse(value)),
        binding: {
          key: "description",
          partition: "interface",
          events: "changed",
          select: interfaces.description,
          read: (record) => record.description,
        },
      },
      version: {
        owner: "interfaces",
        label: "Published version",
        type: "number",
        cardinality: "one",
        operations: ["read"],
        protected: true,
        codec: fieldCodec((value) => z.number().int().positive().parse(value)),
        binding: {
          key: "version",
          partition: "interface",
          events: "scalar",
          select: interfaces.currentVersion,
          read: (record) => record.version,
        },
      },
    },
  });
}
