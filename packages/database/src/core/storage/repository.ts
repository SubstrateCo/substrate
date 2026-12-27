import { billingAccess } from "@substrate/contracts/billing";
import {
  uploadLimit,
  type CreateUploadInput,
  type FilePurpose,
  type StorageScope,
} from "@substrate/contracts/files/input";
import type { PictureKind } from "@substrate/contracts/files/pictures";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { user } from "../authentication/schema";
import { billingFactColumns, billingFacts, BillingRequiredError } from "../billing/access";
import { organizationBilling } from "../billing/schema";
import type { Database, DatabaseExecutor } from "../executor";
import { adminRoleCondition } from "../organizations/roles";
import { member, organization } from "../organizations/schema";
import { createStorageCleanup } from "./cleanup";
import { temporaryObjectKey } from "./object-keys";
import { chargeStorage, releaseStorage, requireStorage, storageUsage } from "./quota";
import { fileUploads, storedFiles, storageCandidates } from "./schema";
import {
  and,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  not,
  notExists,
  sql,
  type SQL,
} from "drizzle-orm";

export async function requireScope(
  db: DatabaseExecutor,
  scope: StorageScope,
  purpose: FilePurpose,
  manage = true,
  uploadBytes?: number,
) {
  if (purpose === "avatar") return;
  if (!scope.organizationId) throw new AccessDeniedError();
  const [membership] = await db
    .select({
      admin: sql<boolean>`${adminRoleCondition(member.role)}`,
      billing: billingFactColumns,
      createdAt: organization.createdAt,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .leftJoin(organizationBilling, eq(organizationBilling.organizationId, member.organizationId))
    .where(and(eq(member.userId, scope.userId), eq(member.organizationId, scope.organizationId)));
  requireMemberRole(purpose, membership?.admin ?? null, manage);
  if (purpose === "file" && uploadBytes !== undefined) {
    const facts = billingFacts(membership!.billing, membership!.createdAt);
    if (!facts) throw new BillingRequiredError();
    const limit = uploadLimit(billingAccess(facts, new Date()).state);
    if (!limit.bytes) throw new BillingRequiredError();
    if (uploadBytes > limit.bytes)
      throw new ValidationError(`Choose files between 1 byte and ${limit.label} each.`);
  }
}

function memberAdmin(scope: StorageScope) {
  if (!scope.organizationId) return sql<boolean | null>`null`;
  return sql<boolean | null>`(select ${adminRoleCondition(member.role)} from ${member}
    where ${member.userId} = ${scope.userId} and ${member.organizationId} = ${scope.organizationId})`;
}

function requireMemberRole(purpose: FilePurpose, admin: boolean | null, manage: boolean) {
  if (admin === null || (manage && purpose === "organization-logo" && !admin))
    throw new AccessDeniedError();
}

/**
 * Declares an upload in the caller's transaction: its object waits under a temporary key until a
 * completion stores it. A person has at most 20 file uploads in progress.
 */
export async function createFileUpload(
  tx: DatabaseExecutor,
  scope: StorageScope,
  input: CreateUploadInput,
  id: string,
  expiresAt: Date,
) {
  let pendingBytes = 0;
  if (input.purpose === "file") {
    // Serialize admissions across this uploader's organizations before taking the count snapshot.
    await tx.update(user).set({ updatedAt: user.updatedAt }).where(eq(user.id, scope.userId));
    const outstanding = await tx
      .select({ size: fileUploads.size, organizationId: fileUploads.organizationId })
      .from(fileUploads)
      .where(
        and(
          eq(fileUploads.uploadedBy, scope.userId),
          eq(fileUploads.purpose, "file"),
          gt(fileUploads.expiresAt, new Date()),
          isNull(fileUploads.deletedAt),
          notExists(
            tx
              .select({ id: storedFiles.id })
              .from(storedFiles)
              .where(eq(storedFiles.id, fileUploads.id)),
          ),
        ),
      )
      .limit(20);
    if (outstanding.length >= 20)
      throw new ConflictError("Too many uploads are in progress. Finish them or try again later.");
    pendingBytes = outstanding.reduce(
      (sum, upload) => (upload.organizationId === scope.organizationId ? sum + upload.size : sum),
      0,
    );
  }
  await requireScope(tx, scope, input.purpose, true, input.size);
  if (input.purpose !== "avatar")
    await requireStorage(tx, scope.organizationId!, input.size, pendingBytes);
  const [upload] = await tx
    .insert(fileUploads)
    .values({
      purpose: input.purpose,
      filename: input.filename,
      contentType: input.contentType,
      size: input.size,
      id,
      uploadedBy: scope.userId,
      ownerUserId: input.purpose === "avatar" ? scope.userId : null,
      organizationId: input.purpose === "avatar" ? null : scope.organizationId,
      temporaryKey: temporaryObjectKey({
        id,
        purpose: input.purpose,
        ownerUserId: input.purpose === "avatar" ? scope.userId : null,
        organizationId: input.purpose === "avatar" ? null : scope.organizationId,
      }),
      expiresAt,
    })
    .returning();
  return upload!;
}

/** The viewer may see the person's avatar outside a shared workspace, such as in a conversation. */
export type SharedAvatar = (
  viewer: { userId: string; organizationId: string },
  personUserId: string,
) => SQL;

export function createStorageRepository(
  db: Database,
  fileReferences: SQL = isNotNull(storedFiles.publishedAt),
  sharedAvatar?: SharedAvatar,
) {
  return {
    ...createStorageCleanup(db, fileReferences),
    requirePictureAccess(scope: StorageScope, purpose: Exclude<PictureKind, "project-icon">) {
      return requireScope(db, scope, purpose);
    },
    async canReadPicture(
      scope: StorageScope,
      purpose: Exclude<PictureKind, "project-icon">,
      ownerId: string,
    ) {
      if (purpose === "avatar" && ownerId === scope.userId) return true;
      if (purpose === "organization-logo") {
        const [membership] = await db
          .select({ userId: member.userId })
          .from(member)
          .where(and(eq(member.userId, scope.userId), eq(member.organizationId, ownerId)));
        return !!membership;
      }
      if (!scope.organizationId) return false;
      const people = [scope.userId, ownerId];
      const members = await db
        .select({ userId: member.userId })
        .from(member)
        .where(
          and(inArray(member.userId, people), eq(member.organizationId, scope.organizationId)),
        );
      if (people.every((id) => members.some((row) => row.userId === id))) return true;
      if (!sharedAvatar) return false;
      const viewer = { userId: scope.userId, organizationId: scope.organizationId };
      const [shared] = await db
        .select({ userId: user.id })
        .from(user)
        .where(and(eq(user.id, ownerId), sharedAvatar(viewer, ownerId)));
      return !!shared;
    },
    createUpload(scope: StorageScope, input: CreateUploadInput, id: string, expiresAt: Date) {
      return db.transaction((tx) => createFileUpload(tx, scope, input, id, expiresAt));
    },
    async getUpload(scope: StorageScope, id: string) {
      const [row] = await db
        .select({ upload: fileUploads, completed: storedFiles, admin: memberAdmin(scope) })
        .from(fileUploads)
        .leftJoin(storedFiles, eq(storedFiles.id, fileUploads.id))
        .where(and(eq(fileUploads.id, id), eq(fileUploads.uploadedBy, scope.userId)));
      if (
        !row ||
        (row.upload.organizationId !== null && row.upload.organizationId !== scope.organizationId)
      )
        throw new AccessDeniedError();
      const { upload, completed, admin } = row;
      if (upload.purpose !== "avatar") {
        if (!scope.organizationId) throw new AccessDeniedError();
        requireMemberRole(upload.purpose, admin, true);
      }
      if (upload.deletedAt) throw new ConflictError("File was deleted. Start a new upload.");
      return { upload, completed };
    },
    /** The active organization's storage, for its members only. */
    async usage(scope: StorageScope) {
      if (!scope.organizationId) throw new AccessDeniedError();
      const usage = await storageUsage(db, scope.organizationId, scope.userId);
      if (!usage) throw new AccessDeniedError();
      return usage;
    },
    /** Rejects a file that cannot fit before its bytes are stored. The insert checks again. */
    requireStorage(organizationId: string, bytes: number) {
      return requireStorage(db, organizationId, bytes);
    },
    async addCandidate(key: string) {
      await db.insert(storageCandidates).values({ objectKey: key }).onConflictDoNothing();
    },
    complete(
      scope: StorageScope,
      id: string,
      verified: { objectKey: string; contentType: string; size: number; sha256: string },
    ) {
      return db.transaction(async (tx) => {
        const [upload] = await tx.select().from(fileUploads).where(eq(fileUploads.id, id));
        if (
          !upload ||
          upload.uploadedBy !== scope.userId ||
          (upload.organizationId !== null && upload.organizationId !== scope.organizationId)
        )
          throw new AccessDeniedError();
        await requireScope(tx, scope, upload.purpose, true, verified.size);
        if (upload.deletedAt) throw new ConflictError("File was deleted. Start a new upload.");
        const stored = () => tx.select().from(storedFiles).where(eq(storedFiles.id, id));
        // A completed upload stays completed after it expires. Otherwise the insert below finds
        // an earlier completion through its conflict, so it needs no read first.
        if (upload.expiresAt <= new Date()) {
          const [existing] = await stored();
          if (existing) return existing;
          throw new ConflictError("Upload expired. Start a new upload.");
        }
        const [file] = await tx
          .insert(storedFiles)
          .values({
            id,
            uploadedBy: upload.uploadedBy,
            ownerUserId: upload.ownerUserId,
            organizationId: upload.organizationId,
            purpose: upload.purpose,
            filename: upload.filename,
            objectKey: verified.objectKey,
            contentType: verified.contentType,
            size: verified.size,
            sha256: verified.sha256,
          })
          .onConflictDoNothing()
          .returning();
        // Only the insert that creates the file counts it; a replay finds the earlier one.
        if (file?.organizationId) await chargeStorage(tx, file.organizationId, file.size);
        const [completed] = file ? [file] : await stored();
        const [current] = await tx
          .select({ deletedAt: fileUploads.deletedAt })
          .from(fileUploads)
          .where(eq(fileUploads.id, id));
        if (!current) throw new AccessDeniedError();
        if (current.deletedAt || !completed)
          throw new ConflictError("File was deleted. Start a new upload.");
        return completed;
      });
    },
    async getReadable(scope: StorageScope, id: string) {
      const [row] = await db
        .select({ file: storedFiles, admin: memberAdmin(scope) })
        .from(storedFiles)
        .where(eq(storedFiles.id, id));
      if (!row) return null;
      const { file } = row;
      if (file.purpose === "avatar") return file.ownerUserId === scope.userId ? file : null;
      if (file.publishedAt) return null;
      if (file.organizationId !== scope.organizationId) return null;
      if (file.uploadedBy !== scope.userId || !scope.organizationId) return null;
      return row.admin !== null ? file : null;
    },
    async deleteFile(scope: StorageScope, id: string) {
      await db.transaction(async (tx) => {
        const [file] = await tx.select().from(storedFiles).where(eq(storedFiles.id, id));
        if (!file) throw new AccessDeniedError();
        const ownedByOtherUser = file.ownerUserId !== null && file.ownerUserId !== scope.userId;
        const inOtherOrganization =
          file.organizationId !== null && file.organizationId !== scope.organizationId;
        if (file.uploadedBy !== scope.userId || ownedByOtherUser || inOtherOrganization)
          throw new AccessDeniedError();
        await requireScope(tx, scope, file.purpose, false);
        const deleted = await tx
          .delete(storedFiles)
          .where(
            and(
              eq(storedFiles.id, id),
              // Reference subqueries use the statement snapshot. Also detect publication
              // that commits while this delete waits for its conditional row write.
              file.publishedAt === null
                ? isNull(storedFiles.publishedAt)
                : eq(storedFiles.publishedAt, file.publishedAt),
              not(fileReferences),
            ),
          )
          .returning({ id: storedFiles.id });
        if (!deleted.length)
          throw new ConflictError("Remove the attachment before deleting this file.");
        await releaseStorage(tx, [file]);
        await tx.update(fileUploads).set({ deletedAt: new Date() }).where(eq(fileUploads.id, id));
        await tx
          .insert(storageCandidates)
          .values({ objectKey: file.objectKey })
          .onConflictDoNothing();
      });
    },
  };
}

export type StorageRepository = ReturnType<typeof createStorageRepository>;
