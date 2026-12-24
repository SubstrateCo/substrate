import { ValidationError } from "../../../errors";
import type { ActorScope } from "../../repository-context";
import { createHash } from "node:crypto";
import { z } from "zod";

/** Organization IDs are opaque text. Keep the complete name within PostgreSQL's 63-byte limit. */
export function workspaceSchemaName({ organizationId }: Pick<ActorScope, "organizationId">) {
  if (!organizationId) throw new ValidationError("Workspace storage requires an organization.");
  return `ws_${createHash("sha256").update(organizationId).digest("hex").slice(0, 60)}`;
}

const storageId = z.uuid();

function compactId(id: string) {
  if (!storageId.safeParse(id).success) throw new ValidationError("Invalid object storage ID.");
  return id.toLowerCase().replaceAll("-", "");
}

export function objectTableName(objectId: string) {
  return `obj_${compactId(objectId)}`;
}

export function fieldColumnName(fieldId: string) {
  return `f_${compactId(fieldId)}`;
}
