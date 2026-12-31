import {
  type createFolder,
  type saveFile,
  type updateFileRecord,
  fileEntryName,
  libraryRecordTypes,
  type LibraryRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";
import { realtimeKeys, recordHint } from "@substrate/contracts/realtime";

import { permissionActorEntityId } from "../../../core/actors/access";
import { workspacePeople } from "../../../core/actors/people";
import { requireOpenAccess } from "../../../core/entities/archive";
import { accessContainerOn } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import { recordCreatedFrom } from "../../../core/links/repository";
import { objectProjection, prepareObjectPatch } from "../../../core/objects";
import { objectChanges } from "../../../core/objects/events";
import { entityAppsEnabled } from "../../../core/permissions/app-visibility";
import { containerGrants } from "../../../core/permissions/repository";
import { entityGrants } from "../../../core/permissions/schema";
import {
  activeScopeActorCondition,
  inlineContainerAccessLevel,
} from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../../core/requests/once";
import { containsText } from "../../../core/search/matching";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { recordSource } from "../../context/source";
import { appliedLabels, labeledEntities, replaceLabels } from "../../labels/repository";
import { releaseDeletedRecords } from "../../resources/deleted-records";
import { resolveAgentAttachments } from "../agent-attachments";
import { fileObject } from "../objects";
import { publishFiles } from "../publication";
import { readFileContent } from "./content";
import {
  folderHasChildren,
  folderPath,
  folderSubtreeIds,
  hasChildFolders,
  requireFolder,
} from "./folder-tree";
import { fileFolders, libraryFiles } from "./library.schema";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";

const types = libraryRecordTypes;

export function libraryRepository(ctx: RepositoryContext) {
  const { db, scope } = ctx;
  const org = scope.organizationId;
  const on = (table: typeof libraryFiles | typeof fileFolders, id: string) =>
    and(eq(table.organizationId, org), eq(table.entityId, id));

  async function get(recordId: string): Promise<LibraryRecord> {
    const { entity, container, level } = await ctx.authorize(recordId, "view", { type: types });
    const folder = entity.entityType === "file_folder";
    const detail = objectProjection(fileObject(org, folder ? "file_folder" : "file"), [
      "parentFolderId",
      "contentType",
      "size",
    ]);
    const fields = {
      ...detail,
      hasChildFolders: folder ? hasChildFolders(ctx, sql`${recordId}::uuid`) : sql<boolean>`false`,
      labels: folder ? sql<null>`NULL` : appliedLabels(org, libraryFiles.entityId),
      path: folderPath(
        ctx,
        folder
          ? sql`${fileFolders.parentFolderEntityId}`
          : sql`${libraryFiles.parentFolderEntityId}`,
      ),
    };
    const [row] = folder
      ? await db.select(fields).from(fileFolders).where(on(fileFolders, recordId))
      : await db
          .select(fields)
          .from(libraryFiles)
          .innerJoin(storedFiles, eq(storedFiles.id, libraryFiles.storedFileId))
          .where(on(libraryFiles, recordId));
    if (!row) throw new AccessDeniedError();
    return {
      entityId: recordId,
      entityType: folder ? "file_folder" : "file",
      name: entity.title,
      parentFolderId: row.parentFolderId,
      hasChildFolders: row.hasChildFolders,
      path: row.path,
      accessEntityId: entity.accessEntityId,
      level,
      archived: !!entity.archivedAt || !!container.archivedAt,
      labels: row.labels ?? undefined,
      contentType: row.contentType,
      size: row.size,
      file: folder ? null : { type: "file_record", recordId },
      createdAt: entity.createdAt.toISOString(),
      updatedAt: entity.updatedAt.toISOString(),
    };
  }

  function changed(entity: {
    entityId: string;
    entityType: LibraryRecord["entityType"];
    accessEntityId: string;
  }) {
    ctx.effects.hint(recordHint(org, entity, ["detail"]));
  }

  async function list(input: ListLibrary) {
    if (input.parentFolderId)
      await ctx.requireAccess(input.parentFolderId, "view", { type: "file_folder" });
    const recursive = input.parentFolderId && (input.query || input.labelIds);
    const inLocation = (table: typeof fileFolders | typeof libraryFiles) => {
      let parent;
      if (!input.query && !recursive) {
        if (input.parentFolderId === null) parent = isNull(table.parentFolderEntityId);
        else if (input.parentFolderId)
          parent = eq(table.parentFolderEntityId, input.parentFolderId);
      }
      return and(eq(table.organizationId, org), parent);
    };
    const entries = db
      .select({
        entityId: fileFolders.entityId,
        parentFolderEntityId: fileFolders.parentFolderEntityId,
        storedFileId: sql<string | null>`NULL::uuid`.as("stored_file_id"),
      })
      .from(fileFolders)
      .where(inLocation(fileFolders))
      .unionAll(
        db
          .select({
            entityId: libraryFiles.entityId,
            parentFolderEntityId: libraryFiles.parentFolderEntityId,
            storedFileId: libraryFiles.storedFileId,
          })
          .from(libraryFiles)
          .where(inLocation(libraryFiles)),
      )
      .as("library_entries");
    const parentId = sql<string | null>`${entries.parentFolderEntityId}`;
    let location;
    if (recursive)
      location = sql`${entities.entityId} IN (
        WITH RECURSIVE folders AS (
          SELECT entity_id FROM ${fileFolders}
          WHERE organization_id = ${org} AND entity_id = ${input.parentFolderId}
          UNION
          SELECT child.entity_id FROM ${fileFolders} child
          JOIN folders parent ON child.parent_folder_entity_id = parent.entity_id
          WHERE child.organization_id = ${org}
        )
        SELECT entity_id FROM folders WHERE entity_id <> ${input.parentFolderId}
        UNION ALL
        SELECT entity_id FROM ${libraryFiles} WHERE organization_id = ${org}
          AND parent_folder_entity_id IN (SELECT entity_id FROM folders)
      )`;
    const container = alias(entities, "library_container");
    const grant = alias(entityGrants, "library_grant");
    const folderRank = sql<number>`CASE WHEN ${entities.entityType} = 'file_folder' THEN 0 ELSE 1 END`;
    const nameOrder = sql<string>`lower(${entities.title})`;
    const cursorEntity = alias(entities, "library_cursor");
    const afterCursor = input.cursor
      ? sql`(${folderRank}, ${nameOrder}, ${entities.entityId}) > (
          SELECT CASE WHEN ${cursorEntity.entityType} = 'file_folder' THEN 0 ELSE 1 END,
            lower(${cursorEntity.title}), ${cursorEntity.entityId}
          FROM ${entities} library_cursor
          WHERE ${cursorEntity.organizationId} = ${org}
            AND ${cursorEntity.entityId} = ${input.cursor}
            AND ${inArray(cursorEntity.entityType, types)}
            AND ${ctx.readable(cursorEntity.entityId)}
        )`
      : undefined;
    // Point reads keep unrelated entities out of the scan, even when a full entity scan would
    // look cheaper to the planner. Keep the alias used by the file object's header projection.
    const header = db
      .select()
      .from(entities)
      .where(
        and(
          eq(entities.organizationId, org),
          eq(entities.entityId, entries.entityId),
          inArray(entities.entityType, types),
          isNull(entities.deletedAt),
        ),
      )
      .limit(1)
      .as("entities");
    const access = db
      .select({
        level: inlineContainerAccessLevel(scope, container, grant.level).as("effective_level"),
        rootArchivedAt: container.archivedAt,
      })
      .from(container)
      .leftJoin(
        grant,
        and(
          eq(grant.organizationId, container.organizationId),
          eq(grant.entityId, container.entityId),
          eq(grant.actorEntityId, permissionActorEntityId(scope)),
        ),
      )
      .where(and(accessContainerOn(container), isNull(container.deletedAt)))
      .limit(1)
      .as("library_access");
    let viewFilter = isNotNull(access.level);
    if (input.view === "mine") viewFilter = eq(access.level, "owner");
    else if (input.view === "shared") viewFilter = ne(access.level, "owner");
    const rows = await db
      .select({
        entityId: entities.entityId,
        entityType: entities.entityType,
        ...objectProjection(fileObject(org, "file"), ["name", "contentType", "size"]),
        parentFolderId: parentId,
        hasChildFolders: hasChildFolders(ctx, sql`${entities.entityId}`),
        path: folderPath(ctx, parentId),
        labels: appliedLabels(org, entities.entityId),
        accessEntityId: entities.accessEntityId,
        level: access.level,
        archived: sql<boolean>`${entities.archivedAt} IS NOT NULL OR ${access.rootArchivedAt} IS NOT NULL`,
        createdAt: entities.createdAt,
        updatedAt: entities.updatedAt,
      })
      .from(entries)
      .innerJoinLateral(header, sql`true`)
      .innerJoinLateral(access, sql`true`)
      .leftJoin(storedFiles, eq(storedFiles.id, entries.storedFileId))
      .where(
        and(
          activeScopeActorCondition(scope),
          entityAppsEnabled(org, entities.entityType, scope.disabledApps),
          viewFilter,
          input.kind
            ? eq(entities.entityType, input.kind === "folder" ? "file_folder" : "file")
            : undefined,
          input.query ? containsText(entities.title, input.query) : undefined,
          input.labelIds
            ? and(
                eq(entities.entityType, "file"),
                sql`${entities.entityId} IN (${labeledEntities(org, input.labelIds)})`,
              )
            : undefined,
          location,
          afterCursor,
        ),
      )
      .orderBy(folderRank, nameOrder, entities.entityId)
      .limit(input.limit + 1);
    return {
      items: rows.slice(0, input.limit).map((row): LibraryRecord => ({
        ...row,
        labels: row.entityType === "file" ? row.labels : undefined,
        entityType: row.entityType === "file_folder" ? "file_folder" : "file",
        level: row.level!,
        file: row.entityType === "file" ? { type: "file_record", recordId: row.entityId } : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.entityId : null,
    };
  }

  async function makeFolder(input: z.output<typeof createFolder>) {
    return ctx.transaction(async (tx) => {
      const repo = libraryRepository(tx);
      const prior = await previousRequest(
        tx,
        "create_folder",
        input.requestId,
        requestFingerprint(input),
      );
      if (prior) return repo.get(prior);
      const destination = await requireFolder(tx, input.parentFolderId);
      const entity = destination
        ? await tx.createChildEntity("file_folder", destination, { title: input.name })
        : await tx.createEntity("file_folder", { title: input.name });
      await tx.db.insert(fileFolders).values({
        organizationId: org,
        entityId: entity.entityId,
        parentFolderEntityId: input.parentFolderId,
      });
      await recordActivity(tx, { entityId: entity.entityId, action: "created" }, entity);
      await recordRequest(tx, "create_folder", input.requestId, entity.entityId);
      return repo.get(entity.entityId);
    });
  }

  /**
   * The one file with this name, ignoring case, that the caller can edit in a folder or at the
   * root. An overwrite replaces its content. Several matches are refused: the save cannot tell
   * which one the caller means.
   */
  async function editableFileNamed(
    tx: RepositoryContext,
    name: string,
    parentFolderId: string | null,
  ) {
    const rows = await tx.db
      .select({ entityId: libraryFiles.entityId })
      .from(libraryFiles)
      .innerJoin(
        entities,
        and(eq(entities.organizationId, org), eq(entities.entityId, libraryFiles.entityId)),
      )
      .where(
        and(
          eq(libraryFiles.organizationId, org),
          parentFolderId
            ? eq(libraryFiles.parentFolderEntityId, parentFolderId)
            : isNull(libraryFiles.parentFolderEntityId),
          isNull(entities.deletedAt),
          sql`lower(${entities.title}) = lower(${name})`,
          tx.readable(libraryFiles.entityId, "edit", "file"),
        ),
      )
      .limit(2);
    if (rows.length > 1)
      throw new ValidationError(
        `Several files named "${name}" are in this location. Rename or delete the others, then save again.`,
      );
    return rows[0]?.entityId;
  }

  async function save(input: z.output<typeof saveFile>) {
    return ctx.transaction(async (tx) => {
      const repo = libraryRepository(tx);
      const prior = await previousRequest(
        tx,
        "save_file",
        input.requestId,
        requestFingerprint(input),
      );
      if (prior) return repo.get(prior);
      const destination = await requireFolder(tx, input.parentFolderId);
      let fileId: string;
      const source = input.file;
      const publish = source.type === "uploaded_file";
      if (publish) {
        fileId = source.fileId;
      } else {
        if (!scope.userId) throw new AccessDeniedError();
        const resolved = await resolveAgentAttachments(
          tx,
          {
            userId: scope.userId,
            organizationId: org,
            actorEntityId: scope.actorEntityId,
          },
          [source],
        );
        fileId = resolved.fileIds[0]!;
      }
      const [file] = await tx.db
        .select()
        .from(storedFiles)
        .where(
          and(
            eq(storedFiles.id, fileId),
            eq(storedFiles.organizationId, org),
            eq(storedFiles.purpose, "file"),
          ),
        );
      if (!file) throw new AccessDeniedError();
      const title = input.name ?? fileEntryName.parse(file.filename);
      const existing = input.overwrite
        ? await editableFileNamed(tx, title, input.parentFolderId)
        : undefined;
      if (existing) {
        const access = await tx.authorize(existing, "edit", { type: "file" });
        if (publish) await publishFiles(tx, access, [fileId]);
        await tx.db
          .update(libraryFiles)
          .set({ storedFileId: fileId })
          .where(on(libraryFiles, existing));
        await tx.updateHeader(existing, { title });
        if (input.labelIds) await replaceLabels(tx, existing, input.labelIds);
        await recordActivity(
          tx,
          {
            entityId: existing,
            action: "updated",
            changedFields: input.labelIds ? ["labelIds"] : [],
            objectChanges: objectChanges(
              fileObject(org, "file"),
              { name: access.entity.title },
              { name: title },
            ),
          },
          access,
        );
        await recordRequest(tx, "save_file", input.requestId, existing);
        return repo.get(existing);
      }
      const entity = destination
        ? await tx.createChildEntity("file", destination, { title })
        : await tx.createEntity("file", { title });
      if (publish) {
        const access = await tx.requireAccess(entity.entityId, "edit");
        await publishFiles(tx, access, [fileId]);
      }
      await tx.db.insert(libraryFiles).values({
        organizationId: org,
        entityId: entity.entityId,
        parentFolderEntityId: input.parentFolderId,
        storedFileId: fileId,
      });
      if (input.labelIds) await replaceLabels(tx, entity.entityId, input.labelIds);
      await recordActivity(tx, { entityId: entity.entityId, action: "created" }, entity);
      await recordRequest(tx, "save_file", input.requestId, entity.entityId);
      if (source.type === "message_attachment")
        await recordSource(
          tx,
          { messageId: source.messageId },
          { entityId: entity.entityId, entityType: "file", accessEntityId: entity.accessEntityId },
        );
      if (source.type === "record_attachment" || source.type === "file_record")
        await recordCreatedFrom(tx, entity.entityId, source.recordId);
      return repo.get(entity.entityId);
    });
  }

  async function update(input: z.output<typeof updateFileRecord>) {
    return ctx.transaction(async (tx) => {
      const repo = libraryRepository(tx);
      const prior = await previousRequest(
        tx,
        "update_file_record",
        input.requestId,
        requestFingerprint(input),
      );
      if (prior) return repo.get(prior);
      const before = await repo.get(input.recordId);
      const moving =
        input.parentFolderId !== undefined && input.parentFolderId !== before.parentFolderId;
      let access;
      let destination = null;
      if (moving && input.parentFolderId) {
        if (input.parentFolderId === input.recordId)
          throw new ValidationError(
            "A folder cannot be moved into itself or one of its descendants.",
          );
        // Claim both source and destination containers in sorted order to avoid cross-container AB-BA deadlocks.
        const [sourceAccess, destinationAccess] = await tx.requireStructuralAccessAll(
          [input.recordId, input.parentFolderId],
          "edit",
          { type: types },
        );
        if (destinationAccess!.entity.entityType !== "file_folder") throw new AccessDeniedError();
        access = sourceAccess!;
        destination = destinationAccess!;
      } else {
        access = await tx.requireStructuralAccess(input.recordId, moving ? "owner" : "edit", {
          type: types,
        });
      }
      requireOpenAccess(access);
      if (input.labelIds && before.entityType !== "file")
        throw new ValidationError("Only saved files can have labels. Omit labelIds for folders.");
      if (destination) requireOpenAccess(destination);
      if (input.parentFolderId !== undefined) {
        const current = await repo.get(input.recordId);
        if (
          current.accessEntityId !== before.accessEntityId ||
          current.parentFolderId !== before.parentFolderId
        )
          throw new ConflictError("This item moved. Reload it before moving again.");
      }
      if (moving) {
        const container = destination?.entity.accessEntityId ?? input.recordId;
        const accessChanges = container !== access.entity.accessEntityId;
        if (accessChanges && access.level !== "owner") throw new AccessDeniedError();
        const ids = await folderSubtreeIds(tx, input.recordId);
        if (input.parentFolderId && ids.includes(input.parentFolderId))
          throw new ValidationError(
            "A folder cannot be moved into itself or one of its descendants.",
          );
        if (accessChanges && !input.confirmAccessChange) {
          const warning = destination
            ? "This item and its contents will inherit the destination folder's sharing, including workspace access."
            : "Moving to My files makes this item and its contents private.";
          throw new ValidationError(
            `${warning} Set confirmAccessChange after the owner asks for this move.`,
          );
        }
        const table = before.entityType === "file_folder" ? fileFolders : libraryFiles;
        await tx.db
          .update(table)
          .set({ parentFolderEntityId: input.parentFolderId })
          .where(on(table, input.recordId));
        if (accessChanges) {
          tx.effects.hint({
            audience: realtimeKeys.entity(org, before.accessEntityId),
            domain: "access",
          });
          tx.effects.hint({ audience: realtimeKeys.entity(org, container), domain: "access" });
          await tx.db
            .delete(entityGrants)
            .where(and(eq(entityGrants.organizationId, org), inArray(entityGrants.entityId, ids)));
          await tx.db
            .update(entities)
            .set({ accessEntityId: container, workspaceLevel: null, updatedAt: new Date() })
            .where(
              and(
                eq(entities.organizationId, org),
                inArray(entities.entityId, ids),
                eq(entities.accessEntityId, before.accessEntityId),
              ),
            );
          if (!destination)
            await tx.db.insert(entityGrants).values({
              organizationId: org,
              entityId: input.recordId,
              actorEntityId: permissionActorEntityId(scope),
              level: "owner",
            });
        }
      }
      const namePlan = prepareObjectPatch(
        fileObject(org, before.entityType),
        { name: before.name },
        {
          name: input.name,
        },
      );
      if (namePlan.changes.length)
        await tx.updateHeader(input.recordId, { title: namePlan.normalized.name });
      if (input.labelIds) {
        await replaceLabels(tx, input.recordId, input.labelIds);
        if (!namePlan.changes.length) await tx.touch(input.recordId);
      }
      await recordActivity(
        tx,
        {
          entityId: input.recordId,
          action: "updated",
          changedFields: [
            ...namePlan.changes.map(() => "title" as const),
            ...(moving ? ["folder" as const] : []),
            ...(input.labelIds ? ["labelIds" as const] : []),
          ],
          objectChanges: objectChanges(
            fileObject(org, before.entityType),
            { name: before.name },
            namePlan.normalized,
          ),
        },
        access,
      );
      await recordRequest(tx, "update_file_record", input.requestId, input.recordId);
      return repo.get(input.recordId);
    });
  }

  async function remove(recordId: string) {
    return ctx.transaction(async (tx) => {
      const access = await tx.authorize(recordId, "delete", { type: types });
      if (access.entity.entityType === "file_folder" && (await folderHasChildren(tx, recordId)))
        throw new ValidationError("Move or delete this folder's contents first.");
      const table = access.entity.entityType === "file_folder" ? fileFolders : libraryFiles;
      await tx.db.delete(table).where(on(table, recordId));
      const [deleted] = await tx.db
        .update(entities)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(entities.organizationId, org),
            eq(entities.entityId, recordId),
            isNull(entities.deletedAt),
          ),
        )
        .returning({ entityId: entities.entityId });
      if (!deleted) throw new ConflictError("This item has already changed. Reload Files.");
      await releaseDeletedRecords(tx, [recordId]);
      tx.effects.hint({
        audience: realtimeKeys.entity(org, access.entity.accessEntityId),
        domain: "access",
      });
      changed({
        ...access.entity,
        entityType: access.entity.entityType === "file" ? "file" : "file_folder",
      });
    });
  }

  async function access(recordId: string) {
    const record = await ctx.authorize(recordId, "view", { type: types });
    const rootId = record.entity.accessEntityId;
    const [members, people] = await Promise.all([
      containerGrants(db, org, rootId),
      workspacePeople(db, scope),
    ]);
    return { members, people };
  }
  return {
    get,
    list,
    createFolder: makeFolder,
    save,
    update,
    content: (recordId: string) => readFileContent(ctx, recordId),
    delete: remove,
    access,
  };
}
