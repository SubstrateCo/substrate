import {
  createFolder,
  saveFile,
  updateFileRecord,
  listLibrary,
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
import { containerGrants } from "../../../core/permissions/repository";
import { entityGrants } from "../../../core/permissions/schema";
import { activeScopeActorCondition } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../../core/requests/once";
import { containsText } from "../../../core/search/matching";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { recordSource } from "../../context/source";
import { releaseDeletedRecords } from "../../resources/deleted-records";
import { resolveAgentAttachments } from "../agent-attachments";
import { fileObject } from "../objects";
import { publishFiles } from "../publication";
import { folderHasChildren, folderPath, folderSubtreeIds, requireFolder } from "./folder-tree";
import { fileFolders, libraryFiles } from "./library.schema";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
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
      path: row.path,
      accessEntityId: entity.accessEntityId,
      level,
      archived: !!entity.archivedAt || !!container.archivedAt,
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

  async function list(raw: ListLibrary) {
    const input = listLibrary.parse(raw);
    if (input.parentFolderId)
      await ctx.requireAccess(input.parentFolderId, "view", { type: "file_folder" });
    const parentId = sql<
      string | null
    >`coalesce(${fileFolders.parentFolderEntityId}, ${libraryFiles.parentFolderEntityId})`;
    let location;
    if (input.parentFolderId === null && !input.query)
      location = and(
        isNull(fileFolders.parentFolderEntityId),
        isNull(libraryFiles.parentFolderEntityId),
      );
    else if (input.parentFolderId && input.query)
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
    else if (input.parentFolderId)
      location = sql`${entities.entityId} IN (
        SELECT ${fileFolders.entityId} FROM ${fileFolders}
        WHERE ${fileFolders.organizationId} = ${org}
          AND ${fileFolders.parentFolderEntityId} = ${input.parentFolderId}
        UNION ALL
        SELECT ${libraryFiles.entityId} FROM ${libraryFiles}
        WHERE ${libraryFiles.organizationId} = ${org}
          AND ${libraryFiles.parentFolderEntityId} = ${input.parentFolderId}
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
    let viewFilter;
    if (input.view === "mine") viewFilter = eq(grant.level, "owner");
    else if (input.view === "shared") viewFilter = ne(grant.level, "owner");
    // LATERAL + LIMIT 1 keeps Postgres driving from entities_library_idx instead of flipping to
    // entity_grants -> entities (which would scan non-library children of shared containers).
    const access = db
      .select({ level: grant.level, rootArchivedAt: container.archivedAt })
      .from(container)
      .innerJoin(
        grant,
        and(
          eq(grant.organizationId, container.organizationId),
          eq(grant.entityId, container.entityId),
          eq(grant.actorEntityId, permissionActorEntityId(scope)),
        ),
      )
      .where(and(accessContainerOn(container), isNull(container.deletedAt), viewFilter))
      .limit(1)
      .as("library_access");
    const rows = await db
      .select({
        entityId: entities.entityId,
        entityType: entities.entityType,
        ...objectProjection(fileObject(org, "file"), ["name", "contentType", "size"]),
        parentFolderId: parentId,
        path: folderPath(ctx, parentId),
        accessEntityId: entities.accessEntityId,
        level: access.level,
        archived: sql<boolean>`${entities.archivedAt} IS NOT NULL OR ${access.rootArchivedAt} IS NOT NULL`,
        createdAt: entities.createdAt,
        updatedAt: entities.updatedAt,
      })
      .from(entities)
      .innerJoinLateral(access, sql`true`)
      .leftJoin(
        fileFolders,
        and(eq(fileFolders.organizationId, org), eq(fileFolders.entityId, entities.entityId)),
      )
      .leftJoin(
        libraryFiles,
        and(eq(libraryFiles.organizationId, org), eq(libraryFiles.entityId, entities.entityId)),
      )
      .leftJoin(storedFiles, eq(storedFiles.id, libraryFiles.storedFileId))
      .where(
        and(
          eq(entities.organizationId, org),
          inArray(entities.entityType, types),
          isNull(entities.deletedAt),
          activeScopeActorCondition(scope),
          input.kind
            ? eq(entities.entityType, input.kind === "folder" ? "file_folder" : "file")
            : undefined,
          input.query ? containsText(entities.title, input.query) : undefined,
          location,
          afterCursor,
        ),
      )
      .orderBy(folderRank, nameOrder, entities.entityId)
      .limit(input.limit + 1);
    return {
      items: rows.slice(0, input.limit).map((row): LibraryRecord => ({
        ...row,
        entityType: row.entityType === "file_folder" ? "file_folder" : "file",
        level: row.level,
        file: row.entityType === "file" ? { type: "file_record", recordId: row.entityId } : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.entityId : null,
    };
  }

  async function makeFolder(raw: z.output<typeof createFolder>) {
    const input = createFolder.parse(raw);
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

  /** The stored file of a file record, with the record's name, which can differ from the upload. */
  async function content(recordId: string) {
    const { entity } = await ctx.requireAccess(recordId, "view", { type: "file" });
    const [row] = await db
      .select({ file: storedFiles })
      .from(libraryFiles)
      .innerJoin(storedFiles, eq(storedFiles.id, libraryFiles.storedFileId))
      .where(on(libraryFiles, recordId));
    if (!row) throw new AccessDeniedError();
    return { ...row.file, name: entity.title };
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

  async function save(raw: z.output<typeof saveFile>) {
    const input = saveFile.parse(raw);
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
      let publish = false;
      if (input.file.type === "uploaded_file") {
        fileId = input.file.fileId;
        publish = true;
      } else {
        if (!scope.userId) throw new AccessDeniedError();
        const resolved = await resolveAgentAttachments(
          tx,
          {
            userId: scope.userId,
            organizationId: org,
            actorEntityId: scope.actorEntityId,
          },
          [input.file],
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
      const title = fileEntryName.parse(input.name ?? file.filename);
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
        await recordActivity(
          tx,
          {
            entityId: existing,
            action: "updated",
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
      await recordActivity(tx, { entityId: entity.entityId, action: "created" }, entity);
      await recordRequest(tx, "save_file", input.requestId, entity.entityId);
      if (input.file.type === "message_attachment")
        await recordSource(
          tx,
          { messageId: input.file.messageId },
          { entityId: entity.entityId, entityType: "file", accessEntityId: entity.accessEntityId },
        );
      if (input.file.type === "record_attachment" || input.file.type === "file_record")
        await recordCreatedFrom(tx, entity.entityId, input.file.recordId);
      return repo.get(entity.entityId);
    });
  }

  async function update(raw: z.output<typeof updateFileRecord>) {
    const input = updateFileRecord.parse(raw);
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
        if (accessChanges && !input.confirmAccessChange)
          throw new ValidationError(
            "Moving changes who can open this item and its contents. Set confirmAccessChange after the owner asks for this move.",
          );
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
            .set({ accessEntityId: container, updatedAt: new Date() })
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
      await recordActivity(
        tx,
        {
          entityId: input.recordId,
          action: "updated",
          changedFields: [
            ...namePlan.changes.map(() => "title" as const),
            ...(moving ? ["folder" as const] : []),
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
    const record = await get(recordId);
    const [members, people] = await Promise.all([
      containerGrants(db, org, record.accessEntityId),
      workspacePeople(db, scope),
    ]);
    return { members, people };
  }
  return { get, list, createFolder: makeFolder, save, update, content, delete: remove, access };
}
