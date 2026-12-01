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

import { permissionActorEntityId } from "../../core/actors/access";
import { activeActorCondition, visibleActorCondition } from "../../core/actors/access";
import { actorDisplayName } from "../../core/actors/display-name";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { recordCreatedFrom } from "../../core/links/repository";
import { entityGrants } from "../../core/permissions/schema";
import type { PermissionLevel, RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { containsText } from "../../core/search/matching";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { recordSource } from "../context/source";
import { resolveAgentAttachments } from "./agent-attachments";
import { folderSubtreeIds, requireFolder } from "./folder-tree";
import { fileFolders, libraryFiles } from "./library.schema";
import { publishFiles } from "./publication";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

const types = libraryRecordTypes;

export function libraryRepository(ctx: RepositoryContext) {
  const { db, scope } = ctx;
  const org = scope.organizationId;
  const on = (table: typeof libraryFiles | typeof fileFolders, id: string) =>
    and(eq(table.organizationId, org), eq(table.entityId, id));

  async function get(recordId: string): Promise<LibraryRecord> {
    const { entity, level } = await ctx.requireAccess(recordId, "view", { type: types });
    const folder = entity.entityType === "file_folder";
    const [row] = folder
      ? await db
          .select({
            parentFolderId: fileFolders.parentFolderEntityId,
            contentType: sql<string | null>`NULL::text`,
            size: sql<number | null>`NULL::integer`,
          })
          .from(fileFolders)
          .where(on(fileFolders, recordId))
      : await db
          .select({
            parentFolderId: libraryFiles.parentFolderEntityId,
            contentType: storedFiles.contentType,
            size: storedFiles.size,
          })
          .from(libraryFiles)
          .innerJoin(storedFiles, eq(storedFiles.id, libraryFiles.storedFileId))
          .where(on(libraryFiles, recordId));
    if (!row) throw new AccessDeniedError();
    return {
      entityId: recordId,
      entityType: folder ? "file_folder" : "file",
      name: entity.title,
      parentFolderId: row.parentFolderId,
      accessEntityId: entity.accessEntityId,
      level,
      archived: !!entity.archivedAt,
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
    if (input.parentFolderId === null) location = isNull(parentId);
    else if (input.parentFolderId !== undefined) location = eq(parentId, input.parentFolderId);
    const rows = await db
      .select({
        entityId: entities.entityId,
        entityType: entities.entityType,
        name: entities.title,
        parentFolderId: parentId,
        accessEntityId: entities.accessEntityId,
        level: sql<PermissionLevel>`${ctx.accessLevel(entities.entityId)}`,
        archived: sql<boolean>`${entities.archivedAt} IS NOT NULL`,
        contentType: storedFiles.contentType,
        size: storedFiles.size,
        createdAt: entities.createdAt,
        updatedAt: entities.updatedAt,
      })
      .from(entities)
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
          ctx.readable(entities.entityId),
          input.kind
            ? eq(entities.entityType, input.kind === "folder" ? "file_folder" : "file")
            : undefined,
          input.query ? containsText(entities.title, input.query) : undefined,
          location,
          input.view === "mine" ? sql`${ctx.accessLevel(entities.entityId)} = 'owner'` : undefined,
          input.view === "shared"
            ? sql`${ctx.accessLevel(entities.entityId)} <> 'owner'`
            : undefined,
          input.cursor ? gt(entities.entityId, input.cursor) : undefined,
        ),
      )
      .orderBy(entities.entityId)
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

  async function content(recordId: string) {
    await ctx.requireAccess(recordId, "view", { type: "file" });
    const [row] = await db
      .select({ file: storedFiles })
      .from(libraryFiles)
      .innerJoin(storedFiles, eq(storedFiles.id, libraryFiles.storedFileId))
      .where(on(libraryFiles, recordId));
    if (!row) throw new AccessDeniedError();
    return row.file;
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
      const access = await tx.requireStructuralAccess(input.recordId, moving ? "owner" : "edit", {
        type: types,
      });
      if (input.parentFolderId !== undefined) {
        const current = await repo.get(input.recordId);
        if (
          current.accessEntityId !== before.accessEntityId ||
          current.parentFolderId !== before.parentFolderId
        )
          throw new ConflictError("This item moved. Reload it before moving again.");
      }
      if (moving) {
        const destination = await requireFolder(tx, input.parentFolderId!);
        const ids = await folderSubtreeIds(tx, input.recordId);
        if (input.parentFolderId && ids.includes(input.parentFolderId))
          throw new ValidationError(
            "A folder cannot be moved into itself or one of its descendants.",
          );
        const container = destination?.entity.accessEntityId ?? input.recordId;
        const accessChanges = container !== before.accessEntityId;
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
      await tx.updateHeader(input.recordId, { title: input.name });
      await recordActivity(
        tx,
        {
          entityId: input.recordId,
          action: "updated",
          changedFields: [
            ...(input.name === undefined ? [] : ["title" as const]),
            ...(moving ? ["folder" as const] : []),
          ],
        },
        access,
      );
      await recordRequest(tx, "update_file_record", input.requestId, input.recordId);
      return repo.get(input.recordId);
    });
  }

  async function remove(recordId: string) {
    return ctx.transaction(async (tx) => {
      const access = await tx.requireStructuralAccess(recordId, "owner", { type: types });
      if (
        access.entity.entityType === "file_folder" &&
        (await folderSubtreeIds(tx, recordId)).length > 1
      )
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
    const members = await db
      .select({ actorEntityId: entityGrants.actorEntityId, level: entityGrants.level })
      .from(entityGrants)
      .where(
        and(eq(entityGrants.organizationId, org), eq(entityGrants.entityId, record.accessEntityId)),
      );
    const people = await db
      .select({
        entityId: actors.entityId,
        name: actorDisplayName(),
        email: user.email,
        image: user.image,
      })
      .from(actors)
      .innerJoin(user, eq(user.id, actors.userId))
      .innerJoin(
        entities,
        and(
          eq(entities.organizationId, actors.organizationId),
          eq(entities.entityId, actors.entityId),
        ),
      )
      .where(
        and(
          eq(actors.organizationId, org),
          eq(actors.type, "human"),
          activeActorCondition(),
          visibleActorCondition(scope),
          isNull(entities.deletedAt),
        ),
      );
    return { members, people };
  }
  return { get, list, createFolder: makeFolder, save, update, content, delete: remove, access };
}
