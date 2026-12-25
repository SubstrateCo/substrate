import { requireOpenAccess } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { fileFolders, libraryFiles } from "./library.schema";
import { sql } from "drizzle-orm";

export async function requireFolder(ctx: RepositoryContext, parentFolderId: string | null) {
  if (!parentFolderId) return null;
  const folder = await ctx.requireStructuralAccess(parentFolderId, "edit", { type: "file_folder" });
  requireOpenAccess(folder);
  return folder;
}

/** The caller claims the folder's access container before checking for any direct child. */
export async function folderHasChildren(ctx: RepositoryContext, folderId: string) {
  const org = ctx.scope.organizationId;
  const [row] = await ctx.db.execute<{ hasChildren: boolean }>(sql`SELECT (
    EXISTS (SELECT 1 FROM ${fileFolders}
      WHERE organization_id = ${org} AND parent_folder_entity_id = ${folderId})
    OR EXISTS (SELECT 1 FROM ${libraryFiles}
      WHERE organization_id = ${org} AND parent_folder_entity_id = ${folderId})
  ) AS "hasChildren"`);
  return row!.hasChildren;
}

/** The caller claims the item's access container before reading or changing its subtree. */
export async function folderSubtreeIds(ctx: RepositoryContext, recordId: string) {
  const org = ctx.scope.organizationId;
  const rows = await ctx.db.execute<{ id: string }>(sql`WITH RECURSIVE folders AS (
    SELECT entity_id FROM ${fileFolders} WHERE organization_id = ${org} AND entity_id = ${recordId}
    UNION SELECT child.entity_id FROM ${fileFolders} child JOIN folders p ON child.parent_folder_entity_id = p.entity_id
      WHERE child.organization_id = ${org}
  ) SELECT entity_id AS id FROM folders
    UNION SELECT entity_id AS id FROM ${libraryFiles} WHERE organization_id = ${org}
      AND parent_folder_entity_id IN (SELECT entity_id FROM folders)
    UNION SELECT ${recordId}::uuid AS id`);
  return rows.map((row) => row.id);
}
