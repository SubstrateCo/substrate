import { entities } from "../../../core/entities/schema";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { fileFolders, libraryFiles } from "./library.schema";
import { sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** Ancestors only, nearest first during traversal and root first in the returned path. */
export function folderPath(ctx: RepositoryContext, parentId: SQL) {
  const folder = alias(entities, "path_folder");
  const container = alias(entities, "path_container");
  const visible = readableJoinedEntity(ctx.scope, folder, container, "view", ["file_folder"]);
  return sql<
    { entityId: string; name: string }[]
  >`CASE WHEN ${parentId} IS NULL THEN '[]'::jsonb ELSE (
    WITH RECURSIVE ancestors AS (
      SELECT path_folder.entity_id, path_folder.title, tree.parent_folder_entity_id,
        0 AS depth, ARRAY[path_folder.entity_id] AS visited
      FROM ${fileFolders} tree
      JOIN ${entities} path_folder ON path_folder.organization_id = tree.organization_id
        AND path_folder.entity_id = tree.entity_id
      JOIN ${entities} path_container ON path_container.organization_id = path_folder.organization_id
        AND path_container.entity_id = path_folder.access_entity_id
      WHERE tree.organization_id = ${ctx.scope.organizationId} AND tree.entity_id = ${parentId}
        AND ${visible}
      UNION ALL
      SELECT path_folder.entity_id, path_folder.title, tree.parent_folder_entity_id,
        ancestors.depth + 1, ancestors.visited || path_folder.entity_id
      FROM ancestors
      JOIN ${fileFolders} tree ON tree.organization_id = ${ctx.scope.organizationId}
        AND tree.entity_id = ancestors.parent_folder_entity_id
      JOIN ${entities} path_folder ON path_folder.organization_id = tree.organization_id
        AND path_folder.entity_id = tree.entity_id
      JOIN ${entities} path_container ON path_container.organization_id = path_folder.organization_id
        AND path_container.entity_id = path_folder.access_entity_id
      WHERE NOT path_folder.entity_id = ANY(ancestors.visited) AND ${visible}
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('entityId', entity_id, 'name', title)
      ORDER BY depth DESC), '[]'::jsonb) FROM ancestors
  ) END`;
}

export async function requireFolder(ctx: RepositoryContext, parentFolderId: string | null) {
  if (!parentFolderId) return null;
  return ctx.authorize(parentFolderId, "edit", { type: "file_folder", structural: true });
}

export function hasChildFolders(ctx: RepositoryContext, parentId: SQL) {
  const child = alias(fileFolders, "child_folder");
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${fileFolders} child_folder
    WHERE ${child.organizationId} = ${ctx.scope.organizationId}
      AND ${child.parentFolderEntityId} = ${parentId}
      AND ${ctx.readable(child.entityId, "view", "file_folder")}
  )`;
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
