import { variantObjectKeys } from "../../records/registry.ts";
import {
  projectTaskConfiguration,
  publishProjectTaskConfiguration,
} from "../../tasks/configuration.ts";
import { id, requestId } from "./shared.ts";
import { z } from "zod";

const configurationObjectKey = z.enum(variantObjectKeys);

const scope = {
  objectKey: configurationObjectKey,
  scopeId: id
    .refine((value) => value !== "00000000-0000-0000-0000-000000000000", {
      message: "Use a nonzero project entity ID for task.",
    })
    .describe("Existing variant scope: project entity ID for task."),
};

export const readObjectConfiguration = z.strictObject(scope);

export const publishObjectConfiguration = z.strictObject({
  requestId,
  ...scope,
  configuration: publishProjectTaskConfiguration,
});

const objectConfigurationResult = z.object({
  ...scope,
  configuration: projectTaskConfiguration,
});

export const objectConfigurationTools = {
  read_object_configuration: {
    title: "Read shared object configuration",
    description:
      "Read shared variants and lifecycle workflows for an object scope, with its current revision. Also returns task fields and layouts for a project. Use this before publishing configuration, not to read or update an individual record. The server checks enabled apps and access to the scope.",
    readOnly: true,
    input: readObjectConfiguration,
    output: objectConfigurationResult,
  },
  publish_object_configuration: {
    title: "Publish shared object configuration",
    description:
      "Create or change shared variants and lifecycle workflows. Read the scope first and submit its full configuration, preserving unchanged IDs and entries. For task use the native project configuration including fields, layouts, layoutByVariant and positions. Provisioning task fields also requires workspace admin permission; project ownership alone is not enough. Safe changes run directly with existing configuration permissions. The server compares current and proposed configuration: destructive changes wait for owner approval. Never supply an approval or destructive flag. A revision conflict requires a fresh read and review, not a guessed revision.",
    readOnly: false,
    idempotent: true,
    targets: [],
    input: publishObjectConfiguration,
    output: objectConfigurationResult,
  },
} as const;
