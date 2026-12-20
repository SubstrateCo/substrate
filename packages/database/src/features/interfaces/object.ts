import { headerAlias } from "../../core/entities/header";
import { defineObject, fieldCodec } from "../../core/objects";
import { interfaces } from "./schema";
import { z } from "zod";

export const interfaceHeader = headerAlias("interface_header");

/** Publication metadata only. Definition content is never part of the native object. */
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
        codec: fieldCodec((value) => z.string().parse(value)),
        binding: {
          key: "interface.name",
          partition: "header",
          events: "changed",
          select: interfaceHeader.title,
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
        codec: fieldCodec((value) => z.string().parse(value)),
        binding: {
          key: "interface.description",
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
          key: "interface.version",
          partition: "interface",
          events: "scalar",
          select: interfaces.currentVersion,
          read: (record) => record.version,
        },
      },
    },
  });
}
