import { variantCatalog } from "../../objects/variants.ts";
import { variantObjectKeys } from "../../records/registry.ts";
import {
  projectTaskConfiguration,
  publishProjectTaskConfiguration,
} from "../../tasks/configuration.ts";
import { id, requestId } from "./shared.ts";
import { z } from "zod";

export const configurationObjectKey = z.enum(variantObjectKeys);
export const configurationDealScopeId = "00000000-0000-0000-0000-000000000000";

const scope = {
  objectKey: configurationObjectKey,
  scopeId: id.describe(
    "Existing variant scope: project entity ID for task, table entity ID for table_row, or 00000000-0000-0000-0000-000000000000 for the workspace deal catalog.",
  ),
};

function validateScope(value: { objectKey: string; scopeId: string }, ctx: z.RefinementCtx) {
  if ((value.objectKey === "deal") !== (value.scopeId === configurationDealScopeId))
    ctx.addIssue({
      code: "custom",
      path: ["scopeId"],
      message:
        "Use the all-zero workspace scope for deal; use a nonzero project or table entity ID for task or table_row.",
    });
}

export const readObjectConfiguration = z.strictObject(scope).superRefine(validateScope);

export const publishCatalogConfiguration = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  catalog: variantCatalog,
});

export const publishObjectConfiguration = z
  .strictObject({
    requestId,
    ...scope,
    configuration: z.union([publishProjectTaskConfiguration, publishCatalogConfiguration]),
  })
  .superRefine((value, ctx) => {
    validateScope(value, ctx);
    const schema =
      value.objectKey === "task" ? publishProjectTaskConfiguration : publishCatalogConfiguration;
    const parsed = schema.safeParse(value.configuration);
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({ ...issue, path: ["configuration", ...issue.path] });
  });

export const objectConfigurationResult = z.object({
  ...scope,
  configuration: z.union([
    projectTaskConfiguration,
    z.strictObject({
      catalog: variantCatalog,
      revision: z.number().int().nonnegative(),
    }),
  ]),
});

export const objectConfigurationTools = {
  read_object_configuration: {
    title: "Read shared object configuration",
    description:
      "Read shared variants and lifecycle workflows for an object scope, with its current revision. Also returns task fields and layouts for a project. Use this before publishing configuration, not to read or update an individual record. The server checks enabled apps and access to the scope.",
    readOnly: true,
    agentOnly: true,
    input: readObjectConfiguration,
    output: objectConfigurationResult,
  },
  publish_object_configuration: {
    title: "Publish shared object configuration",
    description:
      "Create or change shared variants and lifecycle workflows. Read the scope first and submit its full configuration, preserving unchanged IDs and entries. For task use the native project configuration including fields, layouts, layoutByVariant and positions; for deal or table_row use {expectedRevision, catalog}. Provisioning task fields also requires workspace admin permission; project ownership alone is not enough. Safe changes run directly with existing configuration permissions. The server compares current and proposed configuration: destructive changes wait for owner approval. Never supply an approval or destructive flag. A revision conflict requires a fresh read and review, not a guessed revision.",
    readOnly: false,
    agentOnly: true,
    idempotent: true,
    // Scope checks dispatch by objectKey in execution, including the non-record deal scope.
    targets: [],
    input: publishObjectConfiguration,
    output: objectConfigurationResult,
  },
} as const;
